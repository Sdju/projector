import type { JudgeOverride } from "@ai-projector/core/modules/agent-judge/index.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { deviceUrl } from "../../../common/utilities/device-url.ts";
import { discardResponseBody } from "../../../common/utilities/response-body.ts";
import { clearPendingRequest } from "../model/chat-state.ts";
import { answerCommand } from "./commands.ts";
import { EVENTS_UNAVAILABLE, EventStreamRefused, streamViaEvents } from "./event-stream.ts";
import { parseSse } from "./sse.ts";
import type {
  AgentCommand,
  AgentBackendId,
  AgentCapabilities,
  AgentControl,
  AgentSelection,
  AgentSessionInfo,
  AgentTurn,
  MessagePart,
  AgentEvent,
  AgentHistoryTurn,
  AgentCommandRequest,
  AgentPermissionMode,
  MessageChip,
} from "../model/types.ts";

/**
 * Stores a pasted or dropped file on the server. A picture comes back as an inline chip;
 * any other file keeps its place on disk and the chat points at it by absolute path.
 */
export async function uploadAttachment(file: File): Promise<MessageChip> {
  const response = await fetch(`/api/agent/attachments?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "Content-Type": file.type },
    body: file,
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok)
    throw new Error(typeof data.error === "string" ? data.error : "Не удалось загрузить файл");
  const path = typeof data.path === "string" ? data.path : "";
  if (!path) throw new Error("Сервер не вернул путь к файлу");
  const mime = typeof data.mime === "string" ? data.mime : "";
  if (mime.startsWith("image/") && typeof data.id === "string")
    return {
      type: "image",
      id: data.id,
      name: typeof data.name === "string" ? data.name : file.name,
      mime,
    };
  return { type: "file", path };
}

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

export { repairAnswer, repairForm } from "./repair.ts";

/** Stops an answer in progress; closing the page only detaches from it. */
export async function cancelAgentRun(runId: string, base?: string): Promise<void> {
  const path = base ? `${base}/agent/cancel` : deviceUrl("/api/agent/cancel");
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  await discardResponseBody(response);
}

function toolResultUrl(base?: string): string {
  return base ? `${base}/agent/tool-result` : deviceUrl("/api/agent/tool-result");
}

/** Answers a `permission-request` event; the ID is a single-use capability from that stream. */
export async function answerPermission(
  id: string,
  allow: boolean,
  always = false,
  base?: string,
): Promise<void> {
  const response = await fetch(toolResultUrl(base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, output: { allow, always } }),
  });
  await discardResponseBody(response);
  if (!base) clearPendingRequest(id);
  if (!response.ok) throw new Error("Запрос разрешения уже закрыт");
}

/** Answers a `question-request` event: answers by question ID, or `null` to skip the questions. */
export async function answerQuestion(
  id: string,
  answers: Record<string, string[]> | null,
  base?: string,
): Promise<void> {
  const response = await fetch(toolResultUrl(base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, output: answers ? { answers } : {} }),
  });
  await discardResponseBody(response);
  if (!base) clearPendingRequest(id);
  if (!response.ok) throw new Error("Вопрос уже закрыт");
}

/**
 * Answers a `secret-request` event with the typed value, `null` when the user declines. The value
 * goes to the server in this one request and is not kept by the client.
 */
export async function answerSecret(id: string, value: string | null, base?: string): Promise<void> {
  const response = await fetch(toolResultUrl(base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, output: value ? { value } : {} }),
  });
  await discardResponseBody(response);
  if (!base) clearPendingRequest(id);
  if (!response.ok) throw new Error("Запрос секрета уже закрыт");
}

export async function getJson<T>(
  url: string,
  init: RequestInit | undefined,
  failure: string,
): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || failure);
  return data as T;
}

const query = (backend: AgentBackendId, projectId: string) =>
  `backend=${encodeURIComponent(backend)}&projectId=${encodeURIComponent(projectId)}`;

/** Models, effort levels and modes the agent offers in this project. */
export async function fetchControls(
  backend: AgentBackendId,
  projectId: string,
): Promise<{ controls: AgentControl[]; capabilities: AgentCapabilities }> {
  const data = await getJson<{ controls: AgentControl[]; capabilities: AgentCapabilities }>(
    `/api/agent/controls?${query(backend, projectId)}`,
    undefined,
    "Не удалось получить настройки агента",
  );
  return data;
}

/** Slash commands the agent understands in this project. */
export async function fetchCommands(
  backend: AgentBackendId,
  projectId: string,
): Promise<AgentCommand[]> {
  const data = await getJson<{ commands: AgentCommand[] }>(
    `/api/agent/commands?${query(backend, projectId)}`,
    undefined,
    "Не удалось получить команды агента",
  );
  return data.commands;
}

/** The last choice per agent, remembered on disk. */
export async function fetchDefaults(): Promise<Record<string, AgentSelection>> {
  const data = await getJson<{ defaults: Record<string, AgentSelection> }>(
    "/api/agent/defaults",
    undefined,
    "Не удалось получить выбор агента",
  );
  return data.defaults;
}

export async function saveDefault(backend: AgentBackendId, id: string, value: string) {
  await getJson(
    "/api/agent/defaults",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backend, id, value }),
    },
    "Не удалось сохранить выбор агента",
  );
}

export async function fetchSessions(
  backend: AgentBackendId,
  projectId: string,
): Promise<AgentSessionInfo[]> {
  const data = await getJson<{ sessions: AgentSessionInfo[] }>(
    `/api/agent/sessions?${query(backend, projectId)}`,
    undefined,
    "Не удалось получить сессии агента",
  );
  return data.sessions;
}

/** The messages of a past session, ready to show in the chat. */
export async function loadSessionTurns(
  backend: AgentBackendId,
  projectId: string,
  sessionId: string,
): Promise<AgentTurn[]> {
  const data = await getJson<{ turns: AgentTurn[] }>(
    "/api/agent/sessions/load",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backend, projectId, sessionId }),
    },
    "Не удалось открыть сессию",
  );
  return data.turns;
}

/** What taking the project's files back to a step changed, or would change. */
export interface RewindSummary {
  ok: boolean;
  error?: string;
  files: string[];
  insertions?: number;
  deletions?: number;
}

/** Puts the files back to how they were before the message; `dryRun` only reports the change. */
export async function rewindAgentFiles(options: {
  backend: AgentBackendId;
  projectId: string;
  sessionId: string;
  messageId: string;
  dryRun: boolean;
  worktree?: string;
}): Promise<RewindSummary> {
  return getJson<RewindSummary>(
    "/api/agent/rewind-files",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options),
    },
    "Не удалось вернуть файлы",
  );
}

export interface McpServer {
  name: string;
  status: string;
  tools: number;
  error?: string;
}

/** MCP servers the agent starts in this project. */
export async function fetchMcpServers(
  backend: AgentBackendId,
  projectId: string,
): Promise<McpServer[]> {
  const data = await getJson<{ servers: McpServer[] }>(
    `/api/agent/mcp?${query(backend, projectId)}`,
    undefined,
    "Не удалось получить MCP-серверы",
  );
  return data.servers;
}

/** How far an isolated copy of the project has moved from the project. */
export interface WorktreeInfo {
  target?: string;
  pinned?: boolean;
  id: string;
  branch: string;
  changed: number;
}

export async function fetchWorktree(projectId: string, id: string): Promise<WorktreeInfo> {
  return getJson<WorktreeInfo>(
    `/api/agent/worktree?projectId=${encodeURIComponent(projectId)}&id=${encodeURIComponent(id)}`,
    undefined,
    "Не удалось получить состояние копии",
  );
}

const post = (url: string, projectId: string, id: string, failure: string) =>
  getJson<{ merged?: boolean; message?: string }>(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, id }),
    },
    failure,
  );

/** Brings the isolated copy's changes into the project and deletes the copy. */
export const mergeWorktree = (projectId: string, id: string) =>
  post("/api/agent/worktree/merge", projectId, id, "Не удалось влить изменения");

/** Deletes the isolated copy with everything the agent did in it. */
export const discardWorktree = (projectId: string, id: string) =>
  post("/api/agent/worktree/discard", projectId, id, "Не удалось удалить копию");
