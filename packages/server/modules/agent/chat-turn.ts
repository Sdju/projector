import { randomUUID } from "node:crypto";
import { answerPreview } from "@ai-projector/core/modules/agent-answer/index.ts";
import type { AgentFailure } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { createRun, rememberSession, removeRun } from "./agent-runs.ts";
import { clearRecentRunForChat, setRecentRunResume } from "./recent-runs.ts";
import { readAgentHistory, writeAgentHistory } from "./history.ts";
import { readChatFeatures } from "./history-store.ts";
import { readChatJudge } from "./judge-store.ts";
import { readChatRole } from "./role-store.ts";
import { collectRunResult } from "./run-result.ts";
import { registerRunCommandOverlay } from "./run-commands.ts";
import { runAgent, agentNeedsClientHistory } from "./registry.ts";
import {
  historyFrom,
  sessionOf,
  summarize,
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
  let runId = "";
  let previousHistory: AgentHistoryTurn[] = [];
  let sessionId: string | undefined;
  let storedRole: AgentRoleSnapshot | undefined;
  try {
    await withChatLock(chat, async () => {
      const saved = (await readAgentHistory(chat)) as unknown as SavedTurn[];
      previousHistory = agentNeedsClientHistory(backend) ? historyFrom(saved) : [];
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
        approvals: false,
        role: storedRole,
        features: readChatFeatures(chat),
        judge: readChatJudge(chat),
        messageId: userTurnId,
        assistantId: assistantTurnId,
        ...(sessionId ? { sessionId } : {}),
        ...(input.selection ? { selection: input.selection } : {}),
        ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
        ...(input.serverCommands ? { serverCommands: true } : {}),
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
      await writeAgentHistory(
        chat,
        [...saved, userTurn, assistantTurn],
        input.hidden ? undefined : { project: projectId, backend },
        undefined,
        undefined,
        storedRole ?? undefined,
        undefined,
      );
    });
    if (input.onTurnIds) await input.onTurnIds({ runId, userTurnId, assistantTurnId });
  } catch (error) {
    if (runId) await removeRun(runId).catch(() => {});
    throw error;
  }

  await clearRecentRunForChat(chat).catch(() => {});
  void setRecentRunResume(chat, null).catch(() => {});

  const result = collectRunResult((session) => {
    void rememberSession(runId, session).catch(() => {});
  });
  let collected = "";
  let finalText: string | undefined;
  let finalSession: string | undefined;
  let lastError: string | undefined;
  let failure: AgentFailure | undefined;
  const tools: SavedTool[] = [];
  const parts: NonNullable<SavedTurn["parts"]> = [];
  const emit = result.capture((event, data) => {
    const body = (data ?? {}) as Record<string, unknown>;
    if (event === "session" && typeof body.id === "string") finalSession = body.id;
    else if (event === "text" && typeof body.text === "string") {
      collected += body.text;
      const previous = parts.at(-1) as { type?: string; text?: string } | undefined;
      if (previous?.type === "text" && typeof previous.text === "string") {
        previous.text += body.text;
      } else {
        parts.push({ type: "text", text: body.text });
      }
    } else if (event === "done" && typeof body.text === "string" && body.text)
      finalText = body.text;
    else if (event === "error") {
      lastError = typeof body.error === "string" ? body.error : "Ошибка агента";
      failure = body.failure as AgentFailure | undefined;
    } else if (event === "tool" && typeof body.id === "string") {
      const existing = tools.find((tool) => tool.id === body.id);
      const detail = summarize(body.input);
      if (existing) {
        if (existing.status === "running") existing.detail = detail;
        existing.input = detail;
        if (typeof body.kind === "string") existing.kind = body.kind;
        if (typeof body.label === "string") existing.label = body.label;
        if (Array.isArray(body.paths) && body.paths.length) existing.paths = body.paths as string[];
      } else {
        tools.push({
          id: body.id,
          name: typeof body.name === "string" ? body.name : "tool",
          status: "running",
          input: detail,
          detail,
          startedAt: Date.now(),
          ...(typeof body.kind === "string" ? { kind: body.kind } : {}),
          ...(typeof body.label === "string" ? { label: body.label } : {}),
          ...(Array.isArray(body.paths) && body.paths.length
            ? { paths: body.paths as string[] }
            : {}),
          ...(typeof body.parent === "string" ? { parent: body.parent } : {}),
        });
      }
      parts.push({ type: "tool", id: body.id });
    } else if (event === "tool-result" && typeof body.id === "string") {
      const tool = tools.find((item) => item.id === body.id);
      if (tool) {
        tool.status = body.error ? "error" : "done";
        tool.detail = summarize(body.error ?? body.output);
        tool.endedAt = Date.now();
      }
    }
    input.onEvent?.(event, data);
  });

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
    ...(input.commands ? { commands: input.commands } : {}),
    run: { id: runId, attach: false },
    abort: input.signal,
    emit,
  };
  // Without a project no page serves the built-in MCP process of an external agent.
  const unregisterOverlay =
    input.commands && !projectId
      ? registerRunCommandOverlay(runId, { scopes: new Set(), commands: input.commands })
      : undefined;
  try {
    await runAgent(options);
  } catch (error) {
    result.fail(error);
    lastError ??= error instanceof Error ? error.message : "Ошибка агента";
  } finally {
    unregisterOverlay?.();
  }

  const answer = (finalText ?? collected).trim();
  if (answer && !parts.some((part) => (part as { type?: string }).type === "text")) {
    parts.push({ type: "text", text: answer });
  }
  const session = finalSession ?? result.session ?? sessionId;
  const aborted = input.signal?.aborted === true;
  const failed = !!lastError || !!failure;
  const status: HeadlessChatTurnResult["status"] = aborted ? "stopped" : failed ? "error" : "done";
  const failureMessage = lastError ?? failure?.message;
  const failureInfo: AgentFailure | undefined =
    failure ??
    (failureMessage
      ? { class: "unknown", message: failureMessage, code: null, retryable: null }
      : undefined);

  const finalTools = tools.map((tool) => ({
    ...tool,
    ...(tool.status === "running"
      ? { status: "error" as const, detail: "Выполнение прервано", endedAt: Date.now() }
      : {}),
  }));
  await withChatLock(chat, async () => {
    const saved = (await readAgentHistory(chat)) as unknown as SavedTurn[];
    let changed = false;
    const next = saved.map((turn): SavedTurn => {
      if (turn.id !== assistantTurnId) return turn;
      changed = true;
      const { run: _run, ...rest } = turn;
      return {
        ...rest,
        text: answer,
        tools: finalTools,
        parts,
        ...(session ? { session: { backend, id: session } } : {}),
        ...(status === "stopped" ? { stopped: true } : {}),
        ...(failureMessage ? { failure: failureMessage } : {}),
        ...(failureInfo ? { failureInfo } : {}),
      };
    });
    if (!changed) {
      next.push(
        {
          id: userTurnId,
          role: "user",
          text: message,
          at: startedAt,
          tools: [],
          ...(input.auto ? { auto: input.auto.id, autoTitle: input.auto.title } : {}),
        },
        {
          id: assistantTurnId,
          role: "assistant",
          text: answer,
          at: Date.now(),
          tools: finalTools,
          parts,
          ...(session ? { session: { backend, id: session } } : {}),
          ...(status === "stopped" ? { stopped: true } : {}),
          ...(failureMessage ? { failure: failureMessage } : {}),
          ...(failureInfo ? { failureInfo } : {}),
        },
      );
    }
    await writeAgentHistory(chat, next);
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
}

/** Marks a headless answer left open by a server restart as interrupted instead of retrying it. */
export async function failInterruptedChatTurn(
  chat: string,
  assistantTurnId: string | undefined,
  message = "Выполнение прервано перезапуском сервера",
): Promise<void> {
  if (!assistantTurnId) return;
  await withChatLock(chat, async () => {
    const saved = (await readAgentHistory(chat)) as unknown as SavedTurn[];
    let changed = false;
    const next = saved.map((turn): SavedTurn => {
      if (turn.id !== assistantTurnId || turn.role !== "assistant" || turn.failure) return turn;
      changed = true;
      return {
        ...turn,
        tools: turn.tools.map((tool) =>
          tool.status === "running"
            ? {
                ...tool,
                status: "error" as const,
                detail: "Выполнение прервано",
                endedAt: Date.now(),
              }
            : tool,
        ),
        failure: message,
        failureInfo: {
          class: "transport_error",
          message,
          code: "server_restart",
          retryable: true,
        },
      };
    });
    if (changed) await writeAgentHistory(chat, next);
  });
}
