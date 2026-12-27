import { isJudgeVerdict } from "@ai-projector/core/modules/agent-judge/index.ts";
import {
  isAgentFailure,
  sanitizeFailureText,
  type AgentFailure,
} from "@ai-projector/core/modules/agent-failure/index.ts";
import type { AgentQuestion } from "./command-bridge.ts";
import type { AgentEventName } from "./backend.ts";
import type { GitSnapshot } from "./jobs-files.ts";
import { normalizeTouchedPaths, pathsOfCall } from "./jobs-files.ts";
import { asString } from "../transport/index.ts";
import { hotState } from "../hot-state/index.ts";
import {
  JOURNAL_LIMIT,
  publicJob,
  saveJob,
  saveJournal,
  type AgentJob,
  type AgentJobStatus,
  type JobPending,
  type JournalEntry,
} from "./jobs-store.ts";

const CLIP = 4000;
const SAVE_DELAY_MS = 400;

/** The full answer kept with a job. */
export const RESULT_LIMIT = 100_000;

const TERMINAL = new Set<AgentJobStatus>(["done", "error", "stopped"]);
export const isFinished = (status: AgentJobStatus) => TERMINAL.has(status);

/** A job this server drives right now. The registry lives on `globalThis`: a hot reload keeps it. */
export interface Live {
  job: AgentJob;
  journal: JournalEntry[];
  abort: AbortController;
  waiters: Set<() => void>;
  stopping: boolean;
  failure?: string;
  /** Safe class, code and reset time of the failure; the string above stays for old records. */
  failureInfo?: AgentFailure;
  final?: string;
  collected: string;
  /** Offset in the raw stream, independent of journal truncation and chunk boundaries. */
  answerStart?: number;
  snapshot?: GitSnapshot;
  touched: Set<string>;
  tools?: Map<string, string>;
  saveTimer?: ReturnType<typeof setTimeout>;
  /** Set once the final status is visible; resolves after the record, journal and registry are settled. */
  finalizing?: Promise<void>;
}

export const live = hotState("projectorAgentJobs", () => new Map<string, Live>());

type JobFinishedListener = (job: AgentJob) => void;
const jobFinishedListeners = hotState(
  "projectorAgentJobFinishedListeners",
  () => new Set<JobFinishedListener>(),
);

/** Registers a sync listener for a job that reached done/error/stopped; returns an unsubscribe. */
export function onJobFinished(listener: JobFinishedListener): () => void {
  jobFinishedListeners.add(listener);
  return () => jobFinishedListeners.delete(listener);
}

export function notifyJobFinished(job: AgentJob): void {
  for (const listener of jobFinishedListeners) {
    try {
      listener(publicJob(job));
    } catch {
      // A listener must never break finishing the job record.
    }
  }
}

/** Big tool inputs and outputs are cut: the journal shows what happened, not every byte. */
export function shrink(value: unknown): unknown {
  if (typeof value === "string") return value.length > CLIP ? `${value.slice(0, CLIP)}…` : value;
  if (value == null || typeof value !== "object") return value;
  try {
    const text = JSON.stringify(value);
    return text.length > CLIP ? `${text.slice(0, CLIP)}…` : value;
  } catch {
    return "";
  }
}

export function wake(entry: Live): void {
  for (const waiter of entry.waiters) waiter();
}

/** Writes the record now; the journal is written soon after, once per burst of events. */
export async function persist(entry: Live): Promise<void> {
  await saveJob(entry.job).catch(() => {});
}
export function persistJournalLater(entry: Live): void {
  if (entry.saveTimer) return;
  entry.saveTimer = setTimeout(() => {
    entry.saveTimer = undefined;
    void saveJournal(entry.job.id, entry.journal).catch(() => {});
  }, SAVE_DELAY_MS);
  entry.saveTimer.unref();
}
export async function flushJournal(entry: Live): Promise<void> {
  clearTimeout(entry.saveTimer);
  entry.saveTimer = undefined;
  await saveJournal(entry.job.id, entry.journal).catch(() => {});
}

export function record(entry: Live, event: string, data: unknown): void {
  const at = Date.now();
  const last = entry.journal.at(-1);
  const text = (data as { text?: unknown } | undefined)?.text;
  if ((event === "text" || event === "thought") && typeof text === "string") {
    const lastText = (last?.data as { text?: string } | undefined)?.text;
    if (last?.event === event && lastText !== undefined) {
      (last.data as { text: string }).text = lastText + text;
      last.at = at;
      persistJournalLater(entry);
      return;
    }
  }
  entry.journal.push({ at, event, data });
  if (entry.journal.length > JOURNAL_LIMIT)
    entry.journal.splice(0, entry.journal.length - JOURNAL_LIMIT);
  persistJournalLater(entry);
}

export function change(entry: Live, status: AgentJobStatus): void {
  const { job } = entry;
  if (job.status === status) return;
  job.status = status;
  job.rev++;
  record(entry, "status", { status });
  void persist(entry);
  wake(entry);
}

/** Back to `running` when nothing waits for the user any more. */
export function settle(entry: Live): void {
  if (entry.job.status === "needs-user" && !entry.job.pending.length) change(entry, "running");
}

export function canvasRequestPending(id: string, jobId?: string) {
  for (const { job } of live.values()) {
    if (
      job.canvasTask &&
      (!jobId || job.id === jobId) &&
      job.pending.some((card) => card.id === id)
    )
      return true;
  }
  return false;
}

export function addPending(entry: Live, card: JobPending): void {
  entry.job.pending.push(card);
  entry.job.rev++;
  if (entry.job.status === "running") change(entry, "needs-user");
  else {
    void persist(entry);
    wake(entry);
  }
}

export function dropPending(entry: Live, id: string): void {
  const before = entry.job.pending.length;
  entry.job.pending = entry.job.pending.filter((card) => card.id !== id);
  if (entry.job.pending.length === before) return;
  entry.job.rev++;
  void persist(entry);
  wake(entry);
  settle(entry);
}

const phases = new Map([
  ["thinking", "Обдумывает"],
  ["routing", "Выбирает модель"],
  ["retrying", "Повторяет запрос"],
  ["fallback", "Меняет модель"],
  ["compacting", "Сжимает контекст"],
  ["background", "Фоновая работа"],
]);

function observe(entry: Live, operation?: string, changed = false) {
  const { job } = entry;
  const next = entry.tools?.size ? [...entry.tools.values()].at(-1) : operation;
  if (!changed && job.operation === next) return;
  job.operation = next;
  job.rev++;
  wake(entry);
}

/** Folds one event of the agent into the job: the journal, the answer, the cards that wait. */
export function onEvent(entry: Live, event: AgentEventName, data: unknown): void {
  const { job } = entry;
  const body = (data ?? {}) as Record<string, unknown>;
  // Only a new foreground action separates messages. Usage, status and late
  // tool results may arrive between two deltas of the same answer.
  if (
    event === "thought" ||
    event === "input" ||
    event === "question-request" ||
    event === "permission-request" ||
    (event === "tool" &&
      !body.parent &&
      !entry.tools?.has(asString(body.id) || asString(body.name)))
  )
    entry.answerStart = entry.collected.length;
  switch (event) {
    case "status":
    case "context":
    case "usage": {
      const model = asString(body.model);
      const provider = asString(body.provider);
      if (model || provider) {
        const usage = (job.usage ??= {});
        if (model) usage.model = model;
        if (provider) usage.provider = provider;
      }
      if (event === "usage") {
        // Each report covers one request (or a backend's aggregate for the turn).
        const counts = [body.input, body.output, body.cacheRead, body.cacheWrite].filter(
          (n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
        );
        const usage = (job.usage ??= {});
        if (counts.length)
          usage.totalTokens = counts.reduce((sum, n) => sum + n, usage.totalTokens ?? 0);
        if (typeof body.cost === "number" && Number.isFinite(body.cost) && body.cost >= 0)
          usage.costUsd = (usage.costUsd ?? 0) + body.cost;
      }
      // ACP context occupancy isn't spend. Its cost is for the session.
      if (event === "context") {
        const { amount, currency } = (body.cost ?? {}) as Record<string, unknown>;
        if (
          typeof amount === "number" &&
          Number.isFinite(amount) &&
          amount >= 0 &&
          typeof currency === "string" &&
          currency
        )
          job.sessionCost = { amount, currency };
        else if (!model && !provider) return;
      }
      const phase = asString(body.phase);
      observe(entry, event === "status" ? (phases.get(phase) ?? phase) : job.operation, true);
      return;
    }
    case "text":
      observe(entry, "Пишет ответ");
      if (typeof body.text === "string") entry.collected += body.text;
      record(entry, event, { text: body.text });
      return;
    case "thought":
      observe(entry, "Обдумывает");
      record(entry, event, { text: body.text });
      return;
    case "session": {
      if (typeof body.id === "string") job.sessionId = body.id;
      job.rev++;
      void persist(entry);
      return;
    }
    case "tool": {
      const name = asString(body.name);
      const explicitPaths = normalizeTouchedPaths(body.paths, job.cwd);
      const paths = explicitPaths.length ? explicitPaths : pathsOfCall(name, body.input, job.cwd);
      const tools = (entry.tools ??= new Map());
      tools.set(asString(body.id) || name, name);
      const size = entry.touched.size;
      for (const path of paths) entry.touched.add(path);
      if (entry.touched.size !== size)
        job.files = [...new Set([...job.files, ...entry.touched])].sort().slice(0, 500);
      observe(entry, name, entry.touched.size !== size);
      record(entry, event, { ...body, input: shrink(body.input) });
      return;
    }
    case "tool-result":
      entry.tools?.delete(asString(body.id) || asString(body.name));
      observe(entry);
      record(entry, event, { ...body, output: shrink(body.output) });
      return;
    case "input":
    case "notice":
      record(entry, event, body);
      return;
    case "task":
      record(entry, event, body);
      return;
    case "permission-request": {
      const id = String(body.id ?? "");
      record(entry, event, { ...body, input: shrink(body.input) });
      addPending(entry, {
        id,
        kind: "permission",
        tool: String(body.tool ?? ""),
        title: String(body.title || body.tool || "Разрешение"),
        detail: typeof body.detail === "string" ? body.detail : undefined,
        persistent: body.persistent === true,
        ...(isJudgeVerdict(body.judge) ? { judge: body.judge } : {}),
      });
      return;
    }
    case "judge":
      record(entry, event, body);
      return;
    case "question-request": {
      const id = String(body.id ?? "");
      const questions = Array.isArray(body.questions) ? (body.questions as AgentQuestion[]) : [];
      record(entry, event, body);
      addPending(entry, {
        id,
        kind: "question",
        title: typeof body.title === "string" && body.title ? body.title : "Вопрос агента",
        questions: questions.map((item) => ({
          id: item.id,
          question: item.question,
          header: item.header,
          options: item.options ?? [],
          multiple: item.multiple === true,
          custom: item.custom,
          optional: item.optional,
        })),
        custom: body.custom === true,
      });
      return;
    }
    case "done":
      if (typeof body.text === "string" && body.text) entry.final = body.text;
      return;
    case "error": {
      const text = typeof body.error === "string" ? body.error : "Ошибка агента";
      const info = isAgentFailure(body.failure)
        ? body.failure
        : {
            class: "unknown" as const,
            message: sanitizeFailureText(text) || "Ошибка агента",
            code: null,
            retryable: null,
          };
      entry.failure = info.message;
      entry.failureInfo = info;
      return;
    }
    default:
      return;
  }
}
