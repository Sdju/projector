import { ownsTask } from "./canvas.ts";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  isWorkflowRunFinished,
  isWorkflowSlotId,
  summarizeWorkflowRun,
  type WorkflowRun,
  type WorkflowRunSummary,
  type WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import { withFileLock, writeFileAtomic } from "../atomic-files/index.ts";

const RUN_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_STORED_RUNS = 200;

export function workflowsRootDir(): string {
  return join(dataDir(), "workflows");
}

export function userWorkflowsDir(): string {
  return join(workflowsRootDir(), "scripts");
}

export function workflowRunsDir(): string {
  return join(workflowsRootDir(), "runs");
}

export function workflowSlotsFile(): string {
  return join(workflowsRootDir(), "slots.json");
}

function runFile(id: string): string {
  return join(workflowRunsDir(), id, "run.json");
}

function runDir(id: string): string {
  return join(workflowRunsDir(), id);
}

export type SlotOverrideMap = Partial<Record<WorkflowSlotId, string>>;

export async function readSlotOverrides(): Promise<SlotOverrideMap> {
  try {
    const raw = await readFile(workflowSlotsFile(), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SlotOverrideMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isWorkflowSlotId(key) && typeof value === "string" && value.trim()) {
        out[key] = value.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

export async function writeSlotOverride(
  slot: WorkflowSlotId,
  workflowId: string | null,
): Promise<SlotOverrideMap> {
  return withFileLock(workflowSlotsFile(), async () => {
    const current = await readSlotOverrides();
    if (!workflowId) {
      delete current[slot];
    } else {
      current[slot] = workflowId;
    }
    await writeFileAtomic(workflowSlotsFile(), `${JSON.stringify(current, null, 2)}\n`);
    return current;
  });
}

export async function writeRunRecord(run: WorkflowRun): Promise<void> {
  await mkdir(runDir(run.id), { recursive: true });
  await writeFileAtomic(runFile(run.id), `${JSON.stringify(run, null, 2)}\n`, { sync: false });
}

export async function readRunRecord(id: string): Promise<WorkflowRun | undefined> {
  if (!/^[a-f0-9]{12}$/.test(id)) return undefined;
  try {
    const raw = await readFile(runFile(id), "utf8");
    const parsed = JSON.parse(raw) as WorkflowRun;
    if (!parsed || typeof parsed !== "object" || parsed.id !== id) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

export async function removeRunRecord(id: string): Promise<boolean> {
  if (!/^[a-f0-9]{12}$/.test(id)) return false;
  const existing = await readRunRecord(id);
  if (!existing) return false;
  await rm(runDir(id), { recursive: true, force: true });
  return true;
}

export async function listRunIds(): Promise<string[]> {
  try {
    const entries = await readdir(workflowRunsDir());
    return entries.filter((entry) => /^[a-f0-9]{12}$/.test(entry));
  } catch {
    return [];
  }
}

export async function listRunRecords(filter?: {
  projectId?: string;
  workflowId?: string;
}): Promise<WorkflowRunSummary[]> {
  let entries: string[];
  try {
    entries = await readdir(workflowRunsDir());
  } catch {
    return [];
  }
  const runs: WorkflowRun[] = [];
  for (const entry of entries) {
    const run = await readRunRecord(entry);
    if (!run) continue;
    if (filter?.projectId && run.projectId !== filter.projectId) continue;
    if (filter?.workflowId && run.workflowId !== filter.workflowId) continue;
    runs.push(run);
  }
  runs.sort((a, b) => b.createdAt - a.createdAt);
  return runs.slice(0, MAX_STORED_RUNS).map(summarizeWorkflowRun);
}

export async function pruneOldWorkflowRuns(): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(workflowRunsDir());
  } catch {
    return;
  }
  const cutoff = Date.now() - RUN_TTL_MS;
  for (const entry of entries) {
    const run = await readRunRecord(entry);
    if (!run) continue;
    if (
      isWorkflowRunFinished(run.status) &&
      (run.endedAt ?? run.createdAt) < cutoff &&
      (!run.taskWorktree || !ownsTask(run))
    ) {
      await rm(runDir(entry), { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
