import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { completeCommandRequest } from "./command-bridge.ts";
import { removeRun, stopRun } from "./agent-runs.ts";
import type { AgentBackendId, AgentPermissionMode } from "./backend.ts";
import type { AgentSelection } from "./controls.ts";
import {
  snapshotOfRole,
  type AgentRole,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { answerPreview } from "@ai-projector/core/modules/agent-answer/index.ts";
import { mergeJobSelection } from "@ai-projector/core/modules/agent-job/index.ts";
import { getRequestOrigin, withRequestOrigin } from "../access/index.ts";
import { loadProjects } from "../projects/index.ts";
import { dropPending, isFinished, live, persist, record, type Live } from "./jobs-live.ts";
import {
  JOB_RETAIN_MS,
  jobIds,
  loadJob,
  loadJournal,
  newJobId,
  publicJob,
  removeJobFiles,
  saveJob,
  type AgentJob,
  type JournalEntry,
} from "./jobs-store.ts";

import { drive } from "./jobs-run.ts";
import {
  assertAgentRunnable,
  isAgentAvailable,
  isAgentBackend,
  isHostedAgent,
  listAgentBackends,
} from "./registry.ts";
import { createWorktree, removeWorktree } from "./worktrees.ts";
import { startJobRetention } from "./jobs-retention.ts";

export { drive } from "./jobs-run.ts";
export { isFinished, onJobFinished } from "./jobs-live.ts";
export type { AgentJob, AgentJobStatus, JobPending, JournalEntry } from "./jobs-store.ts";

export interface StartJobInput {
  backend: AgentBackendId;
  task: string;
  projectId: string;
  cwd: string;
  canvasTask?: { id: string; blockId: string; runId: string };
  worktree?: { id: string; branch: string };
  /** The Projector chat that started the job; only that chat continues on completion. */
  origin?: string;
  /** The persistent bot that delegated this job; its completion wakes that bot once. */
  botId?: string;
  /** The bot item this job is working on, when the bot linked one. */
  itemId?: string;
  /** A native session to resume: a retry goes on in the same conversation. */
  sessionId?: string;
  /** The role the job is started with; its snapshot is stored with the job. */
  role?: AgentRoleSnapshot;
  selection?: AgentSelection;
  permissionMode?: AgentPermissionMode;
  unattended?: boolean;
}

export function open(job: AgentJob, journal: JournalEntry[]): Live {
  const entry: Live = {
    job,
    journal,
    abort: new AbortController(),
    waiters: new Set(),
    stopping: false,
    collected: "",
    touched: new Set(),
  };
  live.set(job.id, entry);
  return entry;
}

/** Creates a job and starts its agent without waiting for the answer. */
export async function startJob(input: StartJobInput): Promise<AgentJob> {
  assertAgentRunnable(input.backend, input.projectId);
  const job: AgentJob = {
    id: newJobId(),
    backend: input.backend,
    task: input.task,
    projectId: input.projectId,
    cwd: input.cwd,
    ...(input.canvasTask ? { canvasTask: input.canvasTask } : {}),
    ...(input.worktree ? { worktree: input.worktree } : {}),
    history: [{ role: "user", content: input.task }],
    ...(input.origin ? { origin: input.origin } : {}),
    ...(input.botId ? { botId: input.botId } : {}),
    ...(input.itemId ? { itemId: input.itemId } : {}),
    messageId: randomUUID(),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.role ? { role: input.role } : {}),
    ...(input.selection ? { selection: input.selection } : {}),
    ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
    unattended: input.unattended === true,
    requestOrigin: getRequestOrigin(),
    status: "queued",
    rev: 1,
    createdAt: Date.now(),
    result: "",
    files: [],
    pending: [],
  };
  const entry = open(job, []);
  await persist(entry);
  void drive(entry, false);
  return publicJob(job);
}

const JOB_TASK_LIMIT = 20_000;

export interface LaunchProjectJobInput {
  projectId: string;
  backend?: string;
  task: string;
  role?: AgentRole;
  routed?: { backend: string; selection?: AgentSelection };
  /** Controls chosen by the caller; commands pass only safe fields, direct API keeps all. */
  selection?: AgentSelection;
  /** Explicit model for this job; wins over `selection.model`, the role and the router. */
  model?: string;
  mode?: string;
  isolate?: boolean;
  origin?: string;
  botId?: string;
  itemId?: string;
  unattended?: boolean;
  externalBackendError?: string;
}

/** Validates backend, task, project and worktree options, then starts a hosted background job. */
export async function launchProjectJob(input: LaunchProjectJobInput): Promise<AgentJob> {
  const { role, routed } = input;
  if (role && role.kind !== "chat")
    throw new Error("Служебную роль нельзя запустить как фоновое задание");
  const catalog = listAgentBackends(input.projectId);
  const backend = routed?.backend || input.backend?.trim() || role?.agent || "";
  if (role && !routed && backend !== role.agent)
    throw new Error(`Роль «${role.name}» принадлежит агенту ${role.agent}`);
  const isBuiltin = catalog.some(({ id, builtin }) => id === backend && builtin);
  if (!backend || isBuiltin) {
    if (input.externalBackendError) throw new Error(input.externalBackendError);
    const names = catalog
      .filter(({ builtin }) => !builtin)
      .map(({ label }) => label)
      .join(", ");
    throw new Error(`Укажите внешнего агента: ${names}`);
  }
  assertAgentRunnable(backend, input.projectId);
  if (!isHostedAgent(backend)) throw new Error("Этот агент не умеет работать в фоне");
  if (!isAgentAvailable(backend)) throw new Error("Программа этого агента не установлена");
  const task = input.task.trim();
  if (!task) throw new Error("Опишите задание агенту");
  if (task.length > JOB_TASK_LIMIT) throw new Error(`Задание длиннее ${JOB_TASK_LIMIT} символов`);
  const project = (await loadProjects()).find((item) => item.id === input.projectId);
  if (!project) throw new Error("Проект не найден");
  if (!(await stat(project.path).catch(() => null))?.isDirectory())
    throw new Error("Папка проекта не найдена");
  const model = input.model?.trim();
  const selection = mergeJobSelection(routed?.selection ?? role?.selection, {
    ...(input.selection ? { selection: input.selection } : {}),
    ...(model ? { model } : {}),
  });
  const mode =
    input.mode || role?.permissionMode || selection.mode || selection["permission-mode"] || "";
  // Every agent reads the mode its own way: from `permissionMode` or from the selection.
  if (mode) {
    selection.mode = mode;
    selection["permission-mode"] = mode;
  }
  let cwd = project.path;
  let worktree: { id: string; branch: string } | undefined;
  if (input.isolate === true || role?.isolate === true) {
    const copy = await createWorktree(project.id, project.path);
    cwd = copy.cwd;
    worktree = { id: copy.id, branch: copy.branch };
  }
  try {
    return await startJob({
      backend,
      task,
      projectId: project.id,
      cwd,
      worktree,
      origin: input.origin,
      botId: input.botId,
      itemId: input.itemId,
      permissionMode: mode || undefined,
      selection,
      role: role
        ? snapshotOfRole(routed ? { ...role, routerId: undefined, selection } : role)
        : undefined,
      unattended: input.unattended === true,
    });
  } catch (error) {
    if (worktree) await removeWorktree(project.id, worktree.id, project.path).catch(() => {});
    throw error;
  }
}

/** Rejoins the jobs an earlier server left running; each one is taken over only once. */
export function recoverJobs(prepare?: (backend: AgentBackendId) => Promise<void>): Promise<void> {
  startJobRetention();
  // Two calls at once share one pass: a job that already ended must not be read half-written.
  recovery ??= collect(prepare).finally(() => (recovery = undefined));
  return recovery;
}
let recovery: Promise<void> | undefined;

async function collect(prepare?: (backend: AgentBackendId) => Promise<void>): Promise<void> {
  for (const id of await jobIds()) {
    if (live.has(id)) continue;
    const job = await loadJob(id);
    if (!job) continue;
    if (isFinished(job.status)) {
      if (Date.now() - (job.endedAt ?? job.createdAt) > JOB_RETAIN_MS)
        await removeJobFiles(id).catch(() => {});
      continue;
    }
    if (prepare && !isAgentBackend(job.backend)) {
      await prepare(job.backend);
      if (!isAgentBackend(job.backend)) {
        await stopJob(id);
        continue;
      }
    }
    if (job.canvasTask) {
      await stopJob(id);
      continue;
    }
    job.pending = [];
    job.status = "queued";
    // Registered before anything else is awaited: a second recovery must find it taken.
    const entry = open(job, []);
    entry.journal = await loadJournal(id);
    void withRequestOrigin(job.requestOrigin ?? (job.localOrigin ? "local" : "unknown"), () =>
      drive(entry, !!job.runId),
    );
  }
}

export interface JobSummary extends Omit<AgentJob, "result" | "history"> {
  resultPreview: string;
}

const summarize = (job: AgentJob): JobSummary => {
  const { result, ...rest } = publicJob(job);
  return { ...rest, resultPreview: answerPreview(result, 300) };
};

/** The jobs of all projects (or one), newest first, without their journals. */
export async function listJobs(projectId?: string): Promise<JobSummary[]> {
  const jobs = await Promise.all(
    (await jobIds()).map(async (id) => live.get(id)?.job ?? (await loadJob(id))),
  );
  return jobs
    .filter((job): job is AgentJob => !!job && (!projectId || job.projectId === projectId))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(summarize);
}

export async function readJob(
  id: string,
): Promise<{ job: AgentJob; journal: JournalEntry[] } | null> {
  const entry = live.get(id);
  if (entry) return { job: publicJob(entry.job), journal: structuredClone(entry.journal) };
  const job = await loadJob(id);
  return job ? { job: publicJob(job), journal: await loadJournal(id) } : null;
}

/** Resolves when the job's `rev` passes `rev`, or after `seconds` (at most 45). */
export async function waitForJob(id: string, rev: number, seconds: number) {
  const entry = live.get(id);
  if (entry && entry.job.rev <= rev && seconds > 0) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        entry.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(seconds, 45) * 1000);
      entry.waiters.add(done);
    });
  }
  return readJob(id);
}

export async function stopJob(id: string): Promise<AgentJob | null> {
  const entry = live.get(id);
  if (!entry) {
    const job = await loadJob(id);
    if (job && !isFinished(job.status)) {
      job.status = "stopped";
      job.rev++;
      job.pending = [];
      job.endedAt = Date.now();
      if (job.runId) {
        await stopRun(job.runId);
        await removeRun(job.runId).catch(() => {});
      }
      await saveJob(job);
    }
    return job ? publicJob(job) : null;
  }
  entry.stopping = true;
  entry.abort.abort();
  return publicJob(entry.job);
}

export async function stopBackendJobs(backends: ReadonlySet<AgentBackendId>): Promise<void> {
  const ids = new Set([...live.keys(), ...(await jobIds())]);
  const results = await Promise.allSettled(
    [...ids].map(async (id) => {
      const job = live.get(id)?.job ?? (await loadJob(id));
      if (!job || !backends.has(job.backend)) return;
      if (!isFinished(job.status)) await stopJob(id);
      const deadline = Date.now() + 10000;
      while (live.has(id)) {
        if (Date.now() >= deadline) throw new Error(`Не удалось остановить задание ${id}`);
        await sleep(25);
      }
    }),
  );
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

export interface JobAnswer {
  /** The request to answer; the first waiting one by default. */
  request?: string;
  /**
   * Permissions only: the user's explicit choice. A job permission is never granted by text or by
   * an agent command — the page shows the card and sends this boolean.
   */
  allow?: boolean;
  always?: boolean;
  /** Questions: the answer in the user's own words. */
  text?: string;
  answers?: Record<string, string[]> | null;
}

/** Sends the user's answer to the request the agent waits on; the run goes on. */
export async function answerJob(
  id: string,
  answer: JobAnswer,
  workflowRunId?: string,
): Promise<AgentJob> {
  const entry = live.get(id);
  if (!entry) throw new Error("Задание не ждёт ответа");
  if (entry.job.canvasTask && entry.job.canvasTask.runId !== workflowRunId)
    throw new Error("Ответьте на Canvas задачи");
  const card = answer.request
    ? entry.job.pending.find((item) => item.id === answer.request)
    : entry.job.pending[0];
  if (!card) throw new Error("У задания нет запроса, ожидающего ответа");
  let output: unknown;
  let summary: string;
  if (card.kind === "permission") {
    if (typeof answer.allow !== "boolean")
      throw new Error("Разрешение подтверждает пользователь карточкой в чате Projector");
    const allow = answer.allow;
    const always = answer.always === true;
    output = { allow, always: allow && always };
    summary = allow ? (always ? "разрешено всегда" : "разрешено") : "отклонено";
  } else {
    let answers = answer.answers;
    if (answers === undefined) {
      const first = card.questions?.[0];
      const text = answer.text?.trim();
      answers = first && text ? { [first.id]: [text] } : null;
    }
    output = { answers };
    summary = answers ? JSON.stringify(answers) : "пропущено";
  }
  if (!completeCommandRequest(card.id, { output })) {
    dropPending(entry, card.id);
    throw new Error("Запрос уже неактуален");
  }
  record(entry, "answer", { id: card.id, kind: card.kind, summary });
  dropPending(entry, card.id);
  return publicJob(entry.job);
}

export async function removeJob(id: string): Promise<void> {
  const entry = live.get(id);
  if (entry) {
    if (!isFinished(entry.job.status))
      throw new Error("Задание ещё работает: сначала остановите его");
    // A finished job is still live while its final record and journal are written: let that
    // finish, then remove the files, so nothing is deleted halfway or recreated afterwards.
    await entry.finalizing;
  }
  await removeJobFiles(id);
}
