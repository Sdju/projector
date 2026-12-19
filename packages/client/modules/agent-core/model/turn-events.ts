import type { Project } from "../../project/index.ts";
import { toolLabel } from "../lib/tool-labels.ts";
import { formatToolInput } from "../lib/tool-input.ts";
import { summarize, type ChatState } from "./chat-state.ts";
import { statusPhaseText } from "./events.ts";
import type { AgentEvent, AgentPart, AgentTurn } from "./types.ts";
import {
  applyAnswerEvent,
  resetContent,
  settleAnswerTasks,
} from "@ai-projector/core/modules/agent-answer/index.ts";
export {
  legacyParts,
  appendText,
  appendThought,
  holdsAnswerRun,
  settleAnswerTasks,
} from "@ai-projector/core/modules/agent-answer/index.ts";
export function resetAnswer(assistant: AgentTurn) {
  resetContent(assistant);
  assistant.failure = undefined;
  assistant.failureInfo = undefined;
}

/**
 * The saved answer looks like it was cut off, so a live host for this chat should be rejoined
 * even if `run` was dropped (a remount or reload aborted the stream and used to clear it).
 * A finished answer with only soft-held background tasks is left alone: attaching would wipe it.
 */
export function answerLooksOpen(turn: AgentTurn): boolean {
  if (turn.failure) return false;
  if (turn.tools.some((tool) => tool.status === "running")) return true;
  if (
    (turn.tasks ?? []).some(
      (task) => task.status === "running" && task.background !== true && task.untracked !== true,
    )
  )
    return true;
  return !turn.text.trim();
}

/**
 * The stream of an answer is over: its calls cannot still run, and without a live run behind
 * the turn, the tasks left open are closed too (a stop or a broken stream sends no `done`).
 */
export function closeAnswer(state: ChatState, assistant: AgentTurn, at: number): void {
  for (const chip of assistant.tools)
    if (chip.status === "running") {
      chip.status = "error";
      chip.detail = "Выполнение прервано";
      chip.endedAt = at;
      delete chip.output;
    }
  if (!assistant.run) settleAnswerTasks(state.turns, at);
}

/** A copy of the visible answer: a failed rejoin puts this back instead of saving an empty turn. */
export type AnswerSnapshot = {
  text: string;
  tools: AgentTurn["tools"];
  parts?: AgentPart[];
  tasks?: AgentTurn["tasks"];
  failure?: string;
  failureInfo?: AgentTurn["failureInfo"];
};

export function snapshotAnswer(assistant: AgentTurn): AnswerSnapshot {
  return {
    text: assistant.text,
    tools: assistant.tools.map((tool) => ({ ...tool })),
    ...(assistant.parts ? { parts: assistant.parts.map((part) => ({ ...part })) } : {}),
    ...(assistant.tasks ? { tasks: assistant.tasks.map((task) => ({ ...task })) } : {}),
    ...(assistant.failure !== undefined ? { failure: assistant.failure } : {}),
    ...(assistant.failureInfo !== undefined ? { failureInfo: assistant.failureInfo } : {}),
  };
}

export function restoreAnswer(assistant: AgentTurn, snapshot: AnswerSnapshot): void {
  assistant.text = snapshot.text;
  assistant.tools.splice(0, assistant.tools.length, ...snapshot.tools);
  assistant.parts = snapshot.parts;
  if (snapshot.tasks) assistant.tasks = snapshot.tasks;
  assistant.failure = snapshot.failure;
  assistant.failureInfo = snapshot.failureInfo;
}

/** Keeps the reason on the answer and in the chat banner: the turn can then offer retry. */
export function markAnswerFailed(state: ChatState, assistant: AgentTurn, error: unknown): void {
  const message = error instanceof Error ? error.message : "Агент не ответил";
  state.error = message;
  assistant.failure = message;
}

/**
 * Folds one stream event into the chat and the answer being written. Returns `true` when the
 * history should be saved now: a new session or run is what lets a reload resume the turn.
 */
export function applyAgentEvent(
  state: ChatState,
  assistant: AgentTurn,
  event: AgentEvent,
  ingest: (project: Project) => void,
  at = Date.now(),
): boolean {
  state.lastEventAt = at;
  switch (event.event) {
    case "status":
      state.phase = statusPhaseText(event.data);
      return false;
    case "run":
      assistant.run = event.data.id;
      return true;
    case "session":
      assistant.session = event.data;
      return true;
    case "worktree":
      assistant.worktree = event.data;
      return true;
    case "checkpoint":
      assistant.tail = event.data.tail;
      return true;
    case "commands":
      // An agent that lists its commands while answering knows more than the list asked for.
      state.commands = event.data.commands;
      return false;
    case "controls":
      // What the agent really applied wins over a choice it refused.
      state.controls = event.data.controls;
      state.selection = {
        ...state.selection,
        ...Object.fromEntries(event.data.controls.map((item) => [item.id, item.current])),
      };
      return false;
    case "context":
      assistant.context = event.data;
      return false;
    case "usage":
      assistant.usage = event.data;
      return false;
    case "permission-request":
      state.permissions.push({
        id: event.data.id,
        tool: event.data.tool,
        title: event.data.title || event.data.tool,
        detail:
          event.data.detail?.trim() ||
          formatToolInput(event.data.tool, summarize(event.data.input)),
        persistent: event.data.persistent === true,
        ...(event.data.judge ? { judge: event.data.judge } : {}),
      });
      return false;
    case "question-request":
      state.questions.push(event.data);
      return false;
    case "secret-request":
      state.secrets.push(event.data);
      return false;
    case "project":
      ingest(event.data);
      return false;
    case "error":
      state.error = event.data.error;
      assistant.failure = event.data.error;
      assistant.failureInfo = event.data.failure;
      assistant.run = undefined;
      return false;
    case "command-request":
      return false;
    case "history-committed":
      if (event.data.assistantId === assistant.id) {
        state.continuationRevision = event.data.revision;
      }
      return false;
    default:
      if (event.event === "input" && event.data.inputId)
        state.queue = state.queue.filter((item) => item.id !== event.data.inputId);
      if (event.event === "done") assistant.stopped = event.data.stopped;
      return applyAnswerEvent(assistant, state.turns ?? [], event, at, toolLabel);
  }
}
