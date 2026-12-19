import { reserveChat } from "./chat-reservation.ts";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { resolveJudgeSettings } from "@ai-projector/core/modules/agent-judge/index.ts";
import {
  createRun,
  listLiveRuns,
  readRun,
  rememberSession,
  schedulePrune,
  trackRun,
} from "./agent-runs.ts";
import type { AgentRunRecord } from "./agent-runs.ts";
import {
  createApprovalBridge,
  createQuestionBridge,
  createSecretBridge,
} from "./command-bridge.ts";
import { collectRunResult } from "./run-result.ts";
import { chatMetaOf, readChatFeatures } from "./history-store.ts";
import { readAgentHistory } from "./history.ts";
import { readChatJudge } from "./judge-store.ts";
import { readChatRole } from "./role-store.ts";
import { agentNeedsClientHistory, isAgentAvailable, runAgent } from "./registry.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";
import type { RunDriver } from "./run-hub.ts";
import { driveRun } from "./run-hub.ts";
import { listRecentRuns, setRecentRunResume } from "./recent-runs.ts";
import type { RecentRun } from "./recent-runs.ts";
import { supplementFailureQuotaReset } from "./failure.ts";
import { preferences } from "../preferences/index.ts";
import { createJudgeContext, createJudgedApproval, readJudgeSettings } from "../judge/index.ts";
import { withRequestOrigin } from "../access/index.ts";
import { hotState, readHotState, setHotState } from "../hot-state/index.ts";

/** What the user would have typed to let a stopped answer go on. */
const CONTINUE_MESSAGE = "продолжай";
/** A waiting page sends first: the sweep only takes a plan this old so the two never race. */
const RESUME_GRACE_MS = 30_000;
/** A plan older than this is stale: the chat is better continued by hand. */
const RESUME_OVERDUE_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 30_000;
/** The replayed conversation is bounded; a native session carries its own history. */
const HISTORY_TURNS = 30;
const HISTORY_TEXT_LIMIT = 20_000;
/** A request nobody answers is refused after this long, as in a background job. */
const ANSWER_TIMEOUT_MS = 2 * 60 * 60 * 1000;

/** The fields of a finished run a planned continuation depends on. */
type ResumeCandidate = Pick<RecentRun, "chat" | "projectId" | "status" | "failure" | "resume">;

/**
 * Whether a finished run is due to be continued without a page: the user planned it, the grace
 * period for an open page has passed, the answer stopped on a usage limit and the reset is recent.
 */
export function dueResume(entry: ResumeCandidate, now: number): boolean {
  const plan = entry.resume;
  if (plan?.auto !== true) return false;
  if (plan.at + RESUME_GRACE_MS > now) return false;
  if (entry.status !== "error") return false;
  if (entry.failure?.class !== "usage_limit") return false;
  // A plan missed for a day is stale: sending "continue" long after the reset may be wrong.
  if (now - plan.at >= RESUME_OVERDUE_MS) return false;
  return !!entry.chat && !!entry.projectId;
}

/** Finds the recent run for a chat and supplements its missing quota reset from the limits watch. */
export async function prepareChatResume(chat: string): Promise<RecentRun | undefined> {
  const recent = (await listRecentRuns()).find((item) => item.chat === chat);
  if (recent?.failure?.class !== "usage_limit" || recent.failure.resetAt !== undefined)
    return recent;
  const failure = await supplementFailureQuotaReset(recent.failure, recent.backend);
  if (failure === recent.failure) return recent;
  return { ...recent, failure };
}

const clip = (text: string) =>
  text.length > HISTORY_TEXT_LIMIT ? text.slice(0, HISTORY_TEXT_LIMIT) : text;

/** A saved turn as the validator of `history.ts` guarantees it; its declared type keeps forks only. */
interface SavedTurn {
  role: "user" | "assistant";
  text: string;
  tools: {
    id: string;
    name: string;
    status: "running" | "done" | "error";
    input?: string;
    detail: string;
  }[];
}

/** The saved chat as the model needs it: the last turns with their tool calls, bounded. */
function historyFrom(turns: Awaited<ReturnType<typeof readAgentHistory>>): AgentHistoryTurn[] {
  const saved = turns as unknown as SavedTurn[];
  return saved.slice(-HISTORY_TURNS).map((turn) => ({
    role: turn.role,
    content: clip(turn.text),
    tools: turn.tools.map((tool) => ({
      id: tool.id,
      name: tool.name,
      output: clip(tool.detail),
      ...(tool.input ? { input: clip(tool.input) } : {}),
      failed: tool.status === "error",
    })),
  }));
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Whether every prerequisite of this continuation still holds; a changed answer is not repeated. */
async function ready(entry: RecentRun): Promise<boolean> {
  if (!chatMetaOf(entry.chat)) return false;
  if (!entry.cwd || !(await isDirectory(entry.cwd))) return false;
  if (!isAgentAvailable(entry.backend)) return false;
  if ((await preferences()).disabledAgents.includes(entry.backend)) return false;
  // An agent without the saved transcript here has no session to continue either.
  if (!agentNeedsClientHistory(entry.backend) && !entry.session) return false;
  return true;
}

/**
 * Continues one chat in the background: a stored run, a silent viewer and the same approval,
 * question and secret bridges a background job uses. The result replaces the failed entry, so the
 * panel shows the continuation instead of the old quota error.
 */
async function startResume(entry: RecentRun): Promise<void> {
  const { chat, backend } = entry;
  const cwd = entry.cwd;
  if (!chat || !cwd) return;
  const startedAt = Date.now();
  const abort = new AbortController();
  let runId: string | undefined;
  let driver: RunDriver | undefined;
  let untrack: (() => void) | undefined;
  const result = collectRunResult(
    (session) => {
      if (runId) void rememberSession(runId, session).catch(() => {});
    },
    { backend },
  );
  try {
    activeResumes.set(chat, abort);
    // The plan is claimed before anything else: a page that wakes up now must not send too.
    if (!(await setRecentRunResume(chat, null)) || abort.signal.aborted) return;

    // An agent replaying the saved chat starts from it; an external one continues its native session.
    // The judge still reads the saved transcript so it sees prior context for external agents too.
    const replaysHistory = agentNeedsClientHistory(backend);
    const savedHistory = readAgentHistory(chat);
    const history = historyFrom(
      await (replaysHistory ? savedHistory : savedHistory.catch(() => [])),
    );
    const record: AgentRunRecord = {
      backend,
      message: CONTINUE_MESSAGE,
      history: replaysHistory ? history : [],
      projectId: entry.projectId,
      chat,
      cwd,
      approvals: true,
      role: readChatRole(chat),
      features: readChatFeatures(chat),
      judge: readChatJudge(chat),
      messageId: randomUUID(),
      ...(entry.selection ? { selection: entry.selection } : {}),
      ...(entry.permissionMode ? { permissionMode: entry.permissionMode } : {}),
      ...(entry.session ? { sessionId: entry.session } : {}),
    };
    const id = await createRun(record);
    runId = id;
    driver = driveRun(id, { emit() {}, close() {} });
    untrack = trackRun(id, () => abort.abort());
    const judgeContext = createJudgeContext({ history });
    const emit = result.capture((event, data) => {
      judgeContext.observe(event, data);
      driver?.publish(event, data);
    });
    await runAgent({
      ...record,
      backend,
      run: { id, attach: false },
      approve: async (request) => {
        const bridge = createApprovalBridge(
          (name, data) => emit(name, data),
          abort.signal,
          ANSWER_TIMEOUT_MS,
        );
        const approve = createJudgedApproval({
          approve: bridge,
          emit: (event, data) => emit(event, data),
          settings: resolveJudgeSettings(await readJudgeSettings(), readChatJudge(chat)),
          cwd,
          backend,
          signal: abort.signal,
          context: judgeContext,
        });
        try {
          return await approve(request);
        } catch {
          return false;
        }
      },
      ask: async (request) => {
        const bridge = createQuestionBridge(
          (name, data) => emit(name, data),
          abort.signal,
          ANSWER_TIMEOUT_MS,
          judgeContext.answer,
        );
        try {
          return await bridge(request);
        } catch {
          return null;
        }
      },
      secret: async (request) => {
        const bridge = createSecretBridge(
          (name, data) => emit(name, data),
          abort.signal,
          ANSWER_TIMEOUT_MS,
        );
        try {
          return await bridge(request);
        } catch {
          return null;
        }
      },
      abort: abort.signal,
      emit,
    });
  } catch (error) {
    // An emitted failure is the agent's own verdict; a thrown one is classified here.
    await result.fail(error);
  } finally {
    driver?.finish();
    untrack?.();
    if (activeResumes.get(chat) === abort) activeResumes.delete(chat);
    schedulePrune();
  }

  const stored = runId ? await readRun(runId).catch(() => null) : null;
  const session = stored?.session ?? result.session ?? entry.session;
  // A person may have started a newer run while this one was finishing: its record must win.
  const live = await listLiveRuns().catch(() => []);
  if (live.some((item) => item.chat === chat && item.id !== runId)) return;
  await result.record(
    {
      id: runId ?? randomUUID(),
      backend,
      projectId: entry.projectId,
      chat,
      topic: entry.topic || CONTINUE_MESSAGE,
      ...(session ? { session } : {}),
      cwd,
      ...(entry.selection ? { selection: entry.selection } : {}),
      ...(entry.permissionMode ? { permissionMode: entry.permissionMode } : {}),
      startedAt,
    },
    abort.signal.aborted,
  );
}

// Vite reloads this module without stopping its starts: the guard lives across reloads.
const starting = hotState("projectorChatResumePromises", () => new Map<string, Promise<void>>());
/** Live continuations by chat, so a new message can stop one before it and the user race. */
const activeResumes = hotState("projectorChatResumeRuns", () => new Map<string, AbortController>());

/** A person wrote in the chat: the headless continuation must not keep writing in the same folder. */
export function abortChatResume(chat: string): Promise<void> | undefined {
  activeResumes.get(chat)?.abort();
  return starting.get(chat);
}

/**
 * Starts every continuation that has come due. Runs begin in the background: the sweep must stay
 * short, and the next one will find each chat claimed or already finished.
 */
export async function sweepChatResumes(now = Date.now()): Promise<void> {
  let entries: RecentRun[];
  let live: Awaited<ReturnType<typeof listLiveRuns>>;
  try {
    // The list is read as of the start of the overdue window: `recent-runs` keeps a plan only while
    // it is ahead of the read time, and reading at `now` would drop every plan exactly when it is
    // due. The real `now` below still decides what may actually start.
    [entries, live] = await Promise.all([listRecentRuns(now - RESUME_OVERDUE_MS), listLiveRuns()]);
  } catch {
    return;
  }
  const busy = new Set(live.map((run) => run.chat));
  for (const entry of entries) {
    if (!dueResume(entry, now)) continue;
    if (!entry.chat || busy.has(entry.chat) || starting.has(entry.chat)) continue;
    try {
      if (!(await ready(entry))) continue;
    } catch {
      continue;
    }
    const release = reserveChat(entry.chat);
    if (!release) continue;
    const task = withRequestOrigin(
      entry.resume?.requestOrigin ?? (entry.resume?.localOrigin ? "local" : "unknown"),
      () => startResume(entry),
    )
      .catch(() => {})
      .finally(() => {
        release();
        starting.delete(entry.chat);
      });
    starting.set(entry.chat, task);
  }
}

/**
 * Begins the background sweep: once now and then every 30 seconds. A second call (a hot reload)
 * keeps the timer already running, so a chat is never continued twice.
 */
export function startChatResume(): void {
  if (readHotState<ReturnType<typeof setInterval>>("projectorChatResumeTimer") !== undefined)
    return;
  const timer = setInterval(() => void sweepChatResumes().catch(() => {}), SWEEP_INTERVAL_MS);
  timer.unref();
  setHotState("projectorChatResumeTimer", timer);
  void sweepChatResumes().catch(() => {});
}
