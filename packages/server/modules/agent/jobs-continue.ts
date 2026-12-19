import { stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { withRequestOrigin } from "../access/index.ts";
import { featureEnabled } from "../agent-features/index.ts";
import { hotState } from "../hot-state/index.ts";
import { preferences } from "../preferences/index.ts";
import { findProject } from "../projects/index.ts";
import { listLiveRuns } from "./agent-runs.ts";
import type { AgentBackendId } from "./backend.ts";
import { reserveChat } from "./chat-reservation.ts";
import { runHeadlessChatTurn } from "./chat-turn.ts";
import { readAgentHistory } from "./history.ts";
import { chatMetaOf, readChatFeatures } from "./history-store.ts";
import { buildContinuationCommands } from "./jobs-commands.ts";
import {
  dismissContinuation,
  enqueueContinuation,
  pendingContinuation,
  pendingKeys,
  type PendingContinuation,
} from "./jobs-continuation-store.ts";
import { onJobFinished } from "./jobs-live.ts";
import { loadJob, loadJournal, type AgentJob } from "./jobs-store.ts";
import { listRecentRuns } from "./recent-runs.ts";
import { agentIsBuiltin, isAgentAvailable, isAgentBackend } from "./registry.ts";
import { worktreeCwd } from "./worktrees.ts";

export {
  jobContinuationTitle,
  jobContinuationPrompt,
  shouldContinueJobChat,
} from "./jobs-continuation-store.ts";

interface ContinuationState {
  off?: () => void;
  continuing: Set<string>;
  chatQueues: Map<string, Promise<void>>;
  timer?: ReturnType<typeof setTimeout>;
  prepare?: (backend: string) => Promise<void>;
}

const state = hotState<ContinuationState>("projectorJobContinuation", () => ({
  continuing: new Set<string>(),
  chatQueues: new Map<string, Promise<void>>(),
}));

export async function canChatContinueJobs(
  backend: AgentBackendId,
  features?: string[],
): Promise<boolean> {
  return agentIsBuiltin(backend) || featureEnabled(backend, "ide", features);
}

async function eligibleBackend(item: PendingContinuation) {
  const meta = chatMetaOf(item.chat);
  if (!meta || meta.project !== item.projectId) return;
  if (!isAgentBackend(meta.backend)) await state.prepare?.(meta.backend);
  return isAgentBackend(meta.backend) &&
    isAgentAvailable(meta.backend) &&
    !(await preferences()).disabledAgents.includes(meta.backend) &&
    (await canChatContinueJobs(meta.backend, readChatFeatures(item.chat)))
    ? meta.backend
    : undefined;
}

async function deliver(item: PendingContinuation) {
  const { chat, projectId, key } = item;
  // Recovered hosts may still be running before any viewer has attached.
  let release: (() => void) | undefined;
  while (!release) {
    if (!(await listLiveRuns()).some((run) => run.chat === chat)) release = reserveChat(chat);
    if (!release) await sleep(500, undefined, { ref: false });
  }
  try {
    if (!pendingContinuation(key)) return;
    const backend = await eligibleBackend(item);
    if (!backend) return dismissContinuation(key);
    const project = await findProject(projectId);
    if (!project || !(await stat(project.path)).isDirectory()) return dismissContinuation(key);
    const saved = await readAgentHistory(chat);
    const copy = saved.findLast((turn) => turn.role === "assistant" && turn.worktree)?.worktree;
    const cwd = copy ? await worktreeCwd(projectId, copy.id, project.path) : project.path;
    const recent = (await listRecentRuns()).find(
      (run) => run.chat === chat && run.backend === backend && run.projectId === projectId,
    );
    await withRequestOrigin(item.origin, () =>
      runHeadlessChatTurn({
        chat,
        backend,
        projectId,
        cwd,
        message: item.message,
        selection: recent?.selection,
        permissionMode: recent?.permissionMode,
        auto: { id: item.id, title: item.title },
        approvals: true,
        commandOverlay: true,
        commands: buildContinuationCommands(projectId, item.snapshot),
        continuationKey: key,
        releaseChat: release,
      }),
    );
  } finally {
    release();
  }
}

function schedule(item: PendingContinuation): boolean {
  const { key, chat } = item;
  if (state.continuing.has(key)) return false;
  state.continuing.add(key);
  const previous = state.chatQueues.get(chat) ?? Promise.resolve();
  const next = previous
    .then(() => deliver(item))
    .catch((error) => {
      console.error(`Автопродолжение задания ${item.id}:`, error);
      retryLater();
    })
    .finally(() => {
      state.continuing.delete(key);
      if (state.chatQueues.get(chat) === next) state.chatQueues.delete(chat);
    });
  state.chatQueues.set(chat, next);
  return true;
}

/** The public event deliberately omits origin. Only the private record may supply it. */
export async function continueJobChat(job: AgentJob): Promise<boolean> {
  const key = `${job.id}:${job.messageId}`;
  let item = pendingContinuation(key);
  if (!item) {
    const stored = await loadJob(job.id);
    if (!stored || stored.messageId !== job.messageId) return false;
    item = enqueueContinuation(stored, await loadJournal(job.id));
  }
  if (!item) return false;
  if (!(await eligibleBackend(item))) {
    dismissContinuation(key);
    return false;
  }
  return schedule(item);
}

function retryLater() {
  if (state.off && !state.timer) state.timer = setTimeout(recover, 30_000).unref();
}

function recover() {
  try {
    restorePending();
  } catch (error) {
    console.error("Восстановление продолжений заданий", error);
    retryLater();
  }
}

function restorePending() {
  state.timer = undefined;
  for (const key of pendingKeys()) {
    const item = pendingContinuation(key);
    if (item) schedule(item);
  }
}

export function startJobContinuation(prepare?: (backend: string) => Promise<void>): void {
  if (state.off) return;
  state.prepare = prepare;
  state.off = onJobFinished((job) => {
    void continueJobChat(job).catch((error) => {
      console.error("Продолжение задания", error);
      retryLater();
    });
  });
  recover();
}

export function stopJobContinuation(): void {
  state.off?.();
  state.off = undefined;
  state.prepare = undefined;
  clearTimeout(state.timer);
  state.timer = undefined;
}
