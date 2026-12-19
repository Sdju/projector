import type { JudgeOverride } from "@ai-projector/core/modules/agent-judge/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { answerCommand } from "./commands.ts";
import {
  ChatBusy,
  EVENTS_UNAVAILABLE,
  EventStreamRefused,
  streamViaEvents,
} from "./event-stream.ts";
import { parseSse } from "./sse.ts";
import type {
  AgentBackendId,
  AgentSelection,
  MessagePart,
  AgentEvent,
  AgentHistoryTurn,
  AgentCommandRequest,
  AgentPermissionMode,
} from "../model/types.ts";
/** The run to rejoin no longer exists on the server (finished and collected, or pruned). */
export class AgentRunGone extends Error {}

export async function streamAgent(
  message: string,
  history: AgentHistoryTurn[],
  onEvent: (event: AgentEvent) => void,
  signal?: AbortSignal,
  options: {
    projectId?: string;
    /** The chat's key, so any page can tell which chat the run belongs to. */
    chat?: string;
    sessionId?: string;
    backend?: AgentBackendId;
    permissionMode?: AgentPermissionMode;
    selection?: AgentSelection;
    /** The message with its chips; `message` carries the same text for agents that read text. */
    parts?: MessagePart[];
    /** The message's own ID, which the agent's transcript keeps (a later rewind refers to it). */
    messageId?: string;
    assistantId?: string;
    /** Where the kept conversation ends in the agent's transcript. */
    tail?: string;
    /** Feature ids enabled for this chat, overriding the defaults; an empty list means none. */
    features?: string[];
    /** The chat's own Judge settings; absent means the global ones. */
    judge?: JudgeOverride;
    /** The role snapshot the chat started with; carries its prompt, skills and MCP choice. */
    role?: AgentRoleSnapshot;
    /** The isolated copy of the project the chat works in. */
    worktree?: string;
    /** Start the chat in a new isolated copy of the project. */
    isolate?: boolean;
    commands?: (request: AgentCommandRequest) => Promise<unknown>;
    /** Rejoin the answer an agent process is still producing instead of asking again. */
    attach?: string;
    /** The run the server started: kept before events arrive, so a broken stream can be rejoined. */
    onRun?: (id: string) => void;
  } = {},
): Promise<void> {
  const request = options.attach
    ? { attach: options.attach, approvals: true, commandBridge: !!options.commands }
    : {
        message,
        history,
        projectId: options.projectId,
        chat: options.chat,
        sessionId: options.sessionId,
        backend: options.backend,
        permissionMode: options.permissionMode,
        selection: options.selection,
        parts: options.parts,
        messageId: options.messageId,
        assistantId: options.assistantId,
        tail: options.tail,
        features: options.features,
        judge: options.judge,
        role: options.role,
        worktree: options.worktree,
        isolate: options.isolate,
        approvals: true,
        commandBridge: !!options.commands,
      };

  async function handle(event: AgentEvent) {
    if (event.event !== "command-request") return onEvent(event);
    await answerCommand(event.data.id, event.data, options.commands, signal);
  }
  try {
    if ((await streamViaEvents(request, handle, signal, options.onRun)) !== EVENTS_UNAVAILABLE)
      return;
  } catch (error) {
    if (error instanceof EventStreamRefused)
      throw error.status === 404 ? new AgentRunGone(error.message) : error;
    throw error;
  }
  // The page has no events stream (yet): the answer comes in the body of the response.
  const response = await fetch("/api/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    const message = payload?.error || "Агент недоступен";
    if (response.status === 409) throw new ChatBusy(message);
    throw response.status === 404 ? new AgentRunGone(message) : new Error(message);
  }
  const started = response.headers.get("X-Agent-Run");
  if (started) options.onRun?.(started);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSse(buffer);
    buffer = parsed.rest;
    for (const event of parsed.events) await handle(event);
  }
  if (buffer.trim()) {
    const parsed = parseSse(`${buffer}\n\n`);
    for (const event of parsed.events) await handle(event);
  }
}
