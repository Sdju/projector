import type { AgentFailureClass } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { AgentTaskPatch } from "@ai-projector/core/modules/agent-task/index.ts";

/**
 * A task patch for the ACP mapper. When `hold` is `false`, a background task is shown in the chat
 * but must not block `connection.close` or keep the answer `run` after `done` (completion arrives
 * on a later turn); the hosted process is kept alive via `keep-alive` instead. Absent or `true`
 * means the live run stays open for permissions / completion on this connection.
 */
export type AcpTaskPatch = AgentTaskPatch & { hold?: boolean };

export type AcpUpdate = Record<string, unknown>;

/** The message asks the agent to compact its context: the compaction summary is the answer. */
export function isCompactCommand(
  message: string,
  parts?: readonly { type: string; name?: string }[],
): boolean {
  return (
    message.trim().split(/\s+/, 1)[0] === "/compact" ||
    !!parts?.some((part) => part.type === "command" && part.name?.toLowerCase() === "compact")
  );
}

/** A provider retry an agent reports in its own updates. */
export interface AcpRetry {
  /** The attempt being made (1 is the first repeat). */
  attempt: number;
  /** How long the agent waits before it, when the update tells. */
  delay?: number;
  /** What the provider said: shown in place of the plain "thinking" status. */
  message?: string;
}

/** A context compaction an agent reports: the summary is the result of a manual `/compact`. */
export type AcpCompaction =
  | { id?: string; status: "started" }
  | { id?: string; status: "completed"; summary?: string }
  | { id?: string; status: "cancelled" }
  | { id?: string; status: "failed"; error?: string };

/**
 * A failed turn an agent printed into the answer stream instead of returning a JSON-RPC error.
 * The text is not an answer: the mapper withholds it and reports the failure when the answer ends
 * without any other content. An error after the answer has started is reported immediately.
 */
export interface AcpStreamFailure {
  /** Readable failure text for the chat. */
  message: string;
  /** Stable code for diagnostics; optional. */
  code?: string;
  /** Classification; absent lets the shared classifier read the message. */
  class?: AgentFailureClass;
  /** Whether repeating the request can help; absent lets the chat decide by the message. */
  retryable?: boolean;
}

/** Text of an ACP content block (a string, one block or a list of blocks). */
function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value
      .map((item) => contentText((item as { text?: unknown } | null)?.text ?? ""))
      .filter(Boolean)
      .join("");
  const text = (value as { text?: unknown } | null)?.text;
  return typeof text === "string" ? text : "";
}

/** The standard `compaction_update` of ACP v2, which also carries the summary at the end. */
export function readCompaction(update: AcpUpdate): AcpCompaction | undefined {
  if (update.sessionUpdate !== "compaction_update") return undefined;
  const id = typeof update.compactionId === "string" ? update.compactionId : undefined;
  if (update.status === "in_progress") return { ...(id ? { id } : {}), status: "started" };
  if (update.status === "completed") {
    const summary = contentText(update.summary).trim();
    return { ...(id ? { id } : {}), status: "completed", ...(summary ? { summary } : {}) };
  }
  if (update.status === "cancelled") return { ...(id ? { id } : {}), status: "cancelled" };
  if (update.status === "failed") {
    const error = update.error;
    const message =
      typeof error === "string"
        ? error
        : typeof (error as { message?: unknown } | null)?.message === "string"
          ? (error as { message: string }).message
          : "";
    return { ...(id ? { id } : {}), status: "failed", ...(message ? { error: message } : {}) };
  }
  return undefined;
}

/** A live ACP `notice` for the user: not part of the answer and not session history. */
export interface AcpNotice {
  severity: "info" | "warning" | "error";
  title: string;
  description?: string;
}

export function readNotice(update: AcpUpdate): AcpNotice | undefined {
  if (update.sessionUpdate !== "notice") return undefined;
  const title = typeof update.title === "string" ? update.title.trim() : "";
  if (!title) return undefined;
  const severity =
    update.severity === "warning" || update.severity === "error" ? update.severity : "info";
  const description = typeof update.description === "string" ? update.description.trim() : "";
  return { severity, title, ...(description ? { description } : {}) };
}

/**
 * What one ACP agent adds to the protocol. ACP leaves subagents, background commands and streamed
 * command output to each agent's own extensions, so everything specific to an agent lives in its
 * dialect (the agent module's `dialect.ts`) and the shared mapper only talks to this interface. A dialect
 * holds the state of one chat run: create one per run through `AcpProgram.dialect`.
 */
export interface AcpDialect {
  /**
   * Sees every `session/update` with its `params.sessionId` before it is mapped (e.g. to bind a
   * child subagent session to its parent tool call via `user_message_chunk._meta.taskCallId`).
   */
  observe?(update: AcpUpdate, sessionId?: string): void;
  /** How a tool call is shown: its name, and the call it was made inside of. */
  tool(update: AcpUpdate, sessionId?: string): { name: string; parent?: string };
  /**
   * A message chunk that is not part of the answer (a subagent's): the task changes it causes,
   * and the mapper drops the text. `undefined` is a chunk of the answer itself.
   */
  chunk(update: AcpUpdate, text: string, sessionId?: string): AcpTaskPatch[] | undefined;
  /**
   * A failure the agent wrote as an answer chunk instead of failing the request (Cursor does
   * this). The mapper withholds the text and reports the failure when the answer ends without
   * content; after the answer started, it reports the failure at once.
   */
  streamError?(update: AcpUpdate, text: string): AcpStreamFailure | undefined;
  /** The update comes from inside a subagent, not from the agent answering the user. */
  inner(update: AcpUpdate, sessionId?: string): boolean;
  /** Any tool call or its update: subagents and background commands it starts or advances. */
  call(update: AcpUpdate, id: string, sessionId?: string): AcpTaskPatch[];
  /** Command output the agent streamed outside of the final update; read once per call. */
  output(id: string): string;
  /** A piece of output carried by this update, for showing the command while it still runs. */
  outputChunk(update: AcpUpdate): string;
  /**
   * The result as the chat shows it. An agent may strip its own framing here: the shared chat
   * renders the returned text without knowing which agent wrote it.
   */
  result(update: AcpUpdate, id: string, output: string): string;
  /** A tool call ended with `output`. */
  end(update: AcpUpdate, id: string, output: string, sessionId?: string): AcpTaskPatch[];
  /** The agent started writing the answer: work it left open runs on without it. */
  speak(): AcpTaskPatch[];
  /** The answer ended. */
  finish(): AcpTaskPatch[];
  /**
   * While the connection is held after `end_turn`, optional patches that clear background work
   * when the agent never reports it on the ACP wire (e.g. OpenCode idle_outcome).
   */
  poll?(sessionId: string): AcpTaskPatch[];
  /**
   * Whether the turn ended on an internal handoff (e.g. Kimi `WaitFor` completing a background
   * task) that triggers a follow-up turn even when no hard background hold remains open.
   */
  needsFollowUp?(): boolean;
  /** When a replayed message was written, if its `messageId` tells (ms since the epoch). */
  time(update: AcpUpdate): number | undefined;
  /**
   * A provider retry reported by the agent. `null` clears it (the retry began or succeeded);
   * `undefined` means this update says nothing about retries.
   */
  retry(update: AcpUpdate): AcpRetry | null | undefined;
  /** A context compaction this update reports; `undefined` when it says nothing about one. */
  compaction(update: AcpUpdate): AcpCompaction | undefined;
  /**
   * A notice as the chat shows it, once the user's controls are applied: `model` is the model
   * the turn really runs on. `undefined` drops a notice those controls made stale.
   */
  notice?(notice: AcpNotice, model: string): AcpNotice | undefined;
}

const UUID_V7 = /^([0-9a-f]{8})-?([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The time a UUIDv7 carries in its first 48 bits. */
export function uuidV7Time(id: unknown): number | undefined {
  const match = typeof id === "string" ? UUID_V7.exec(id) : null;
  if (!match) return undefined;
  const time = parseInt(match[1]! + match[2]!, 16);
  return time > 0 ? time : undefined;
}

/** An agent without extensions: every call is a plain tool call. */
export function createPlainDialect(): AcpDialect {
  return {
    tool: (update) => ({ name: String(update.title || update.kind || "tool") }),
    inner: () => false,
    chunk: () => undefined,
    streamError: () => undefined,
    call: () => [],
    output: () => "",
    outputChunk: () => "",
    result: (_update, _id, output) => output,
    end: () => [],
    speak: () => [],
    finish: () => [],
    time: (update) => uuidV7Time(update.messageId),
    retry: () => undefined,
    compaction: readCompaction,
  };
}

/** A dialect that changes only part of the plain one. */
export function extendPlainDialect(parts: Partial<AcpDialect>): AcpDialect {
  return { ...createPlainDialect(), ...parts };
}

export function inputOf(update: AcpUpdate): Record<string, unknown> {
  const input = update.rawInput;
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

export const isOver = (update: AcpUpdate) =>
  update.status === "completed" || update.status === "failed";

/** The last line of what an agent said, cut to fit a row. */
export function shorten(text: string, limit = 200) {
  const line = text.trim().split("\n").at(-1) ?? "";
  return line.length > limit ? `${line.slice(0, limit)}…` : line;
}
