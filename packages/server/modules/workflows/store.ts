import { attachCheckpoints, checkpointData, unpackRun } from "./checkpoint-data.ts";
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
import { createJsonStore, writeFileAtomic } from "../atomic-files/index.ts";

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

function checkpointsFile(id: string): string {
  return join(workflowRunsDir(), id, "checkpoints.json");
}

function runDir(id: string): string {
  return join(workflowRunsDir(), id);
}

const loadedFromDisk = new WeakSet<WorkflowRun>();
const writtenCheckpointRev = new Map<string, number>();

export type SlotOverrideMap = Partial<Record<WorkflowSlotId, string>>;

const slotStore = createJsonStore<SlotOverrideMap>({
  file: workflowSlotsFile,
  empty: () => ({}),
  parse: (parsed) => {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SlotOverrideMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isWorkflowSlotId(key) && typeof value === "string" && value.trim()) {
        out[key] = value.trim();
      }
    }
    return out;
  },
});

export async function readSlotOverrides(): Promise<SlotOverrideMap> {
  return slotStore.read();
}

export async function writeSlotOverride(
  slot: WorkflowSlotId,
  workflowId: string | null,
): Promise<SlotOverrideMap> {
  return slotStore.update((current) => {
    if (!workflowId) delete current[slot];
    else current[slot] = workflowId;
  });
}

export async function writeRunRecord(run: WorkflowRun): Promise<void> {
  await mkdir(runDir(run.id), { recursive: true });
  const data = checkpointData.get(run);
  if (data) {
    if (writtenCheckpointRev.get(run.id) !== data.rev) {
      await writeFileAtomic(
        checkpointsFile(run.id),
        `${JSON.stringify({ version: data.version, values: data.values })}\n`,
        { sync: false },
      );
      writtenCheckpointRev.set(run.id, data.rev);
    }
  } else if (!loadedFromDisk.has(run)) {
    await rm(checkpointsFile(run.id), { force: true });
    writtenCheckpointRev.delete(run.id);
  }
  await writeFileAtomic(runFile(run.id), `${JSON.stringify(run, null, 2)}\n`, {
    sync: false,
  });
  if (isWorkflowRunFinished(run.status)) writtenCheckpointRev.delete(run.id);
}

export async function readRunRecord(id: string): Promise<WorkflowRun | undefined> {
  if (!/^[a-f0-9]{12}$/.test(id)) return undefined;
  try {
    const raw = await readFile(runFile(id), "utf8");
    const parsed = JSON.parse(raw) as WorkflowRun;
    if (!parsed || typeof parsed !== "object" || parsed.id !== id) return undefined;
    const run = unpackRun(parsed);
    loadedFromDisk.add(run);
    return run;
  } catch {
    return undefined;
  }
}

export async function readRunRecordWithCheckpoints(id: string): Promise<WorkflowRun | undefined> {
  const run = await readRunRecord(id);
  if (!run || checkpointData.has(run)) return run;
  try {
    const raw = await readFile(checkpointsFile(id), "utf8");
    attachCheckpoints(run, JSON.parse(raw));
  } catch {
    // Missing or unreadable checkpoints are handled when preparing resume.
  }
  return run;
}

export async function removeRunRecord(id: string): Promise<boolean> {
  if (!/^[a-f0-9]{12}$/.test(id)) return false;
  const existing = await readRunRecord(id);
  if (!existing) return false;
  await rm(runDir(id), { recursive: true, force: true });
  writtenCheckpointRev.delete(id);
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
      writtenCheckpointRev.delete(entry);
    }
  }
}
