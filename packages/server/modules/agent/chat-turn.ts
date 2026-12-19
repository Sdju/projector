import { collectAnswer, committedAnswer } from "./saved-answer.ts";
import { randomUUID } from "node:crypto";
import { answerPreview } from "@ai-projector/core/modules/agent-answer/index.ts";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { createRun, rememberSession, removeRun, trackRun } from "./agent-runs.ts";
import { chatChanged } from "./change-events.ts";
import { createHeadlessApprovalBridges } from "./chat-turn-bridges.ts";
import { clearRecentRunForChat, setRecentRunResume } from "./recent-runs.ts";
import { readAgentHistory, writeHistory } from "./history.ts";
import { readChatFeatures } from "./history-store.ts";
import { readChatJudge } from "./judge-store.ts";
import { readChatRole } from "./role-store.ts";
import { collectRunResult } from "./run-result.ts";
import { registerRunCommandOverlay } from "./run-commands.ts";
import { driveRun, type RunDriver } from "./run-hub.ts";
import { runAgent, agentNeedsClientHistory } from "./registry.ts";
import {
  historyFrom,
  sessionOf,
  withChatLock,
  type SavedTool,
  type SavedTurn,
} from "./chat-turn-history.ts";
import type {
  AgentBackendId,
  AgentPermissionMode,
  AgentRunOptions,
  MessagePart,
} from "./backend.ts";
import type { AgentSelection } from "./controls.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";

export interface HeadlessChatTurnInput {
  chat: string;
  backend: AgentBackendId;
  projectId: string;
  cwd: string;
  message: string;
  parts?: MessagePart[];
  /** Role snapshot to store on a chat that has none yet. */
  role?: AgentRoleSnapshot;
  selection?: AgentSelection;
  permissionMode?: AgentPermissionMode;
  /** The source note shown in the chat instead of pretending the user typed the prompt. */
  auto?: { id: string; title: string };
  /** Keep the chat out of the project's recent chat index (e.g. hidden per-room bot sessions). */
  hidden?: boolean;
  /** The server serves the safe bot command subset for this headless turn. */
  serverCommands?: boolean;
  /** Enables approval, question and secret cards routed through the run hub to open pages. */
  approvals?: boolean;
  /** Routes IDE command requests of a hosted built-in agent through `commands` on the server. */
  commandOverlay?: boolean;
  continuationKey?: string;
  releaseChat?: () => void;
  commands?: (request: import("./command-bridge.ts").CommandRequest) => Promise<unknown>;
  signal?: AbortSignal;
  onTurnIds?: (ids: {
    runId: string;
    userTurnId: string;
    assistantTurnId: string;
  }) => void | Promise<void>;
  onEvent?: (event: string, data: unknown) => void;
}

export interface HeadlessChatTurnResult {
  status: "done" | "error" | "stopped";
  text: string;
  tools: SavedTool[];
  parts: NonNullable<SavedTurn["parts"]>;
  error?: string;
  failure?: AgentFailure;
  session?: string;
  runId: string;
  userTurnId: string;
  assistantTurnId: string;
  resultPreview: string;
}

/**
 * Runs one turn of a saved chat without a page: the same `runAgent` composition as a normal chat,
 * a stored run record, and the result written back into the chat history and recent runs. Both
 * the built-in Projector and external agents are supported; a chat with a native session resumes
 * it, while the built-in agent replays the saved transcript.
 */
export async function runHeadlessChatTurn(
  input: HeadlessChatTurnInput,
): Promise<HeadlessChatTurnResult> {
  const { chat, backend, projectId, cwd, message } = input;
  const userTurnId = randomUUID();
  const assistantTurnId = randomUUID();
  const startedAt = Date.now();
  const abort = new AbortController();
  const onExternalAbort = () => abort.abort();
  if (input.signal) {
    if (input.signal.aborted) abort.abort();
    else input.signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  let runId = "";
  let driver: RunDriver | undefined;
  let untrack: (() => void) | undefined;
  let prior: SavedTurn[] = [];
  let previousHistory: AgentHistoryTurn[] = [];
  let judgeHistory: AgentHistoryTurn[] = [];
  let sessionId: string | undefined;
  let storedRole: AgentRoleSnapshot | undefined;
  try {
    await withChatLock(chat, async () => {
      const saved = (await readAgentHistory(chat)) as unknown as SavedTurn[];
      prior = saved;
      judgeHistory = historyFrom(saved);
      previousHistory = agentNeedsClientHistory(backend) ? judgeHistory : [];
      sessionId = sessionOf(saved, backend);
      storedRole = readChatRole(chat) ?? input.role;
      runId = await createRun({
        backend,
        message,
        parts: input.parts,
        history: previousHistory,
        cwd,
        projectId,
        chat,
        approvals: input.approvals === true,
        role: storedRole,
        features: readChatFeatures(chat),
        judge: readChatJudge(chat),
        messageId: userTurnId,
        assistantId: assistantTurnId,
        ...(sessionId ? { sessionId } : {}),
        ...(input.selection ? { selection: input.selection } : {}),
        ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
        ...(input.serverCommands ? { serverCommands: true } : {}),
        ...(input.commandOverlay ? { commandBridge: true } : {}),
        startedAt,
      });
      const userTurn: SavedTurn = {
        id: userTurnId,
        role: "user",
        text: message,
        at: startedAt,
        tools: [],
        ...(input.auto ? { auto: input.auto.id, autoTitle: input.auto.title } : {}),
      };
      const assistantTurn: SavedTurn = {
        id: assistantTurnId,
        role: "assistant",
        text: "",
        at: startedAt,
        tools: [],
        run: runId,
      };
      writeHistory(chat, [...saved, userTurn, assistantTurn], {
        index: input.hidden ? undefined : { project: projectId, backend },
        role: storedRole ?? undefined,
        continuation: input.continuationKey ? { key: input.continuationKey } : undefined,
      });
    });
    driver = driveRun(runId, { emit() {}, close() {} });
    untrack = trackRun(runId, () => abort.abort());
    chatChanged(chat);
    if (input.onTurnIds) await input.onTurnIds({ runId, userTurnId, assistantTurnId });
  } catch (error) {
    driver?.finish();
    untrack?.();
    input.signal?.removeEventListener("abort", onExternalAbort);
    if (runId) await removeRun(runId).catch(() => {});
    throw error;
  }

  await clearRecentRunForChat(chat).catch(() => {});
  void setRecentRunResume(chat, null).catch(() => {});

  const result = collectRunResult(
    (session) => {
      void rememberSession(runId, session).catch(() => {});
    },
    { backend },
  );
  const content = collectAnswer(backend, prior);
  let approvalBridges: ReturnType<typeof createHeadlessApprovalBridges> | undefined;
  const emit = result.capture((event, data) => {
    approvalBridges?.observe(event, data);
    driver?.publish(event, data);
    content.observe(event, data);
    input.onEvent?.(event, data);
  });

  if (input.approvals) {
    approvalBridges = createHeadlessApprovalBridges({
      chat,
      cwd,
      backend,
      history: judgeHistory,
      signal: abort.signal,
      emit,
    });
  }
  const options: AgentRunOptions = {
    backend,
    message,
    parts: input.parts,
    history: previousHistory,
    cwd,
    projectId,
    chat,
    role: storedRole ?? readChatRole(chat) ?? input.role,
    features: readChatFeatures(chat),
    judge: readChatJudge(chat),
    messageId: userTurnId,
    ...(input.selection ? { selection: input.selection } : {}),
    ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(input.serverCommands ? { serverCommands: true } : {}),
    ...(input.commandOverlay ? { commandOverlay: true } : {}),
    ...(input.commands ? { commands: input.commands } : {}),
    ...(approvalBridges ? approvalBridges.options : {}),
    run: { id: runId, attach: false },
    abort: abort.signal,
    emit,
  };
  // Without a project no page serves the built-in MCP process of an external agent.
  const unregisterOverlay =
    input.commands && (!projectId || input.commandOverlay)
      ? registerRunCommandOverlay(runId, { projectId, scopes: new Set(), commands: input.commands })
      : undefined;
  try {
    try {
      await runAgent(options);
    } catch (error) {
      await result.fail(error);
      content.answer.failure ??= error instanceof Error ? error.message : "Ошибка агента";
    } finally {
      unregisterOverlay?.();
      untrack?.();
      input.signal?.removeEventListener("abort", onExternalAbort);
    }

    const finished = content.finish();
    const {
      text: answer,
      parts,
      tools: finalTools,
      failure: lastError,
      failureInfo: failure,
    } = finished;
    const session = finished.session?.id ?? result.session ?? sessionId;
    const aborted = abort.signal.aborted === true;
    const failed = !!lastError || !!failure;
    const status: HeadlessChatTurnResult["status"] = aborted
      ? "stopped"
      : failed
        ? "error"
        : "done";
    const failureMessage = lastError ?? failure?.message;
    const failureInfo: AgentFailure | undefined =
      failure ??
      (failureMessage
        ? { class: "unknown", message: failureMessage, code: null, retryable: null }
        : undefined);

    await withChatLock(chat, async () => {
      const saved = (await readAgentHistory(chat)) as unknown as SavedTurn[];
      const index = saved.findIndex((turn) => turn.id === assistantTurnId);
      const finalTurn: SavedTurn = {
        ...(index >= 0 ? saved[index] : {}),
        id: assistantTurnId,
        role: "assistant",
        at: startedAt,
        run: undefined,
        ...finished,
        ...(session ? { session: { backend, id: session } } : {}),
        ...(status === "stopped" ? { stopped: true } : {}),
        ...(failureMessage ? { failure: failureMessage } : {}),
        ...(failureInfo ? { failureInfo } : {}),
      };
      if (index >= 0) saved[index] = finalTurn;
      else
        saved.push(
          {
            id: userTurnId,
            role: "user",
            text: message,
            at: startedAt,
            tools: [],
            ...(input.auto ? { auto: input.auto.id, autoTitle: input.auto.title } : {}),
          },
          finalTurn,
        );
      writeHistory(chat, saved, { continuation: input.continuationKey ? "finished" : undefined });
      if (input.continuationKey)
        driver?.publish("history-committed", committedAnswer(chat, assistantTurnId));
    });

    const preview = answerPreview(answer, 300);
    await result
      .record(
        {
          id: runId,
          backend,
          projectId,
          chat,
          topic: message.trim().slice(0, 120),
          ...(session ? { session } : {}),
          cwd,
          ...(input.selection ? { selection: input.selection } : {}),
          ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
          startedAt,
        },
        aborted,
      )
      .catch(() => {});
    await removeRun(runId).catch(() => {});

    return {
      status,
      text: answer,
      tools: finalTools,
      parts,
      ...(failureMessage ? { error: failureMessage } : {}),
      ...(failureInfo ? { failure: failureInfo } : {}),
      ...(session ? { session } : {}),
      runId,
      userTurnId,
      assistantTurnId,
      resultPreview: preview,
    };
  } finally {
    input.releaseChat?.();
    driver?.finish();
    chatChanged(chat);
  }
}

export { failInterruptedChatTurn } from "./chat-turn-history.ts";
