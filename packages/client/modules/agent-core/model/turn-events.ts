import type { Project } from "../../project/index.ts";
import { toolLabel } from "../lib/tool-labels.ts";
import { formatToolInput } from "../lib/tool-input.ts";
import { summarize, type ChatState } from "./chat-state.ts";
import { statusPhaseText } from "./events.ts";
import type { AgentEvent, AgentPart, AgentTurn } from "./types.ts";

/** Parts of a turn: the saved order, or text after tools for turns saved without one. */
export function legacyParts(turn: AgentTurn): AgentPart[] {
  return [
    ...turn.tools.map((tool) => ({ type: "tool" as const, id: tool.id })),
    ...(turn.text ? [{ type: "text" as const, text: turn.text }] : []),
  ];
}

/**
 * Tasks that cannot outlive the answer must not keep running in the chat: a foreground task
 * ends with it, and a background one whose end the agent never reports (`untracked`) is
 * unknown once the answer is over. The turn that started them may be long finished, so every
 * turn is checked — an interrupted answer sends no `done` and leaves its rows spinning.
 */
export function settleAnswerTasks(turns: readonly AgentTurn[], at: number): void {
  for (const turn of turns)
    for (const task of turn.tasks ?? [])
      if (task.status === "running" && (!task.background || task.untracked)) {
        task.status = "stopped";
        task.endedAt = at;
        if (task.untracked) task.summary ??= "Состояние после ответа неизвестно";
      }
}

/** Tracked background work that still needs the live run (permissions / notify after `done`). */
export function holdsAnswerRun(turn: AgentTurn): boolean {
  return (turn.tasks ?? []).some(
    (task) =>
      task.status === "running" &&
      task.background === true &&
      task.untracked !== true &&
      // Soft keep-alive (`hold: false`) does not need the answer stream after end_turn.
      task.hold !== false,
  );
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

type ToolTimes = { startedAt?: number; endedAt?: number };
/**
 * Times of the calls of each answer. A rejoin replays the answer into a cleared turn, and the
 * replay must not restart the clock of a call that was already timed before it.
 */
const toolTimes = new WeakMap<AgentTurn, Map<string, ToolTimes>>();

function timesOf(assistant: AgentTurn): Map<string, ToolTimes> {
  const known = toolTimes.get(assistant);
  if (known) return known;
  const times = new Map<string, ToolTimes>();
  toolTimes.set(assistant, times);
  return times;
}

/** Instructions already shown in each answer: a replayed event must not add its note twice. */
const shownInputs = new WeakMap<AgentTurn, Set<string>>();

/** `done` already arrived; `run` may still be kept for hard-held background work. */
const answerEnded = new WeakSet<AgentTurn>();

function inputsOf(assistant: AgentTurn): Set<string> {
  const known = shownInputs.get(assistant);
  if (known) return known;
  const ids = new Set<string>();
  shownInputs.set(assistant, ids);
  return ids;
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

/** Keeps the times of the calls already seen, then empties the answer for its replay. */
export function resetAnswer(assistant: AgentTurn) {
  const times = timesOf(assistant);
  // The answer is replayed from scratch, so its notes have to be added again.
  shownInputs.delete(assistant);
  answerEnded.delete(assistant);
  for (const tool of assistant.tools)
    if (tool.startedAt !== undefined || tool.endedAt !== undefined)
      times.set(tool.id, { startedAt: tool.startedAt, endedAt: tool.endedAt });
  assistant.text = "";
  assistant.tools.splice(0);
  assistant.parts = [];
  assistant.failure = undefined;
  assistant.failureInfo = undefined;
}

export function appendText(turn: AgentTurn, text: string) {
  const parts = (turn.parts ??= legacyParts({ ...turn, text: turn.text.slice(0, -text.length) }));
  const last = parts.at(-1);
  if (last?.type === "text") last.text += text;
  else parts.push({ type: "text", text });
}

export function appendThought(turn: AgentTurn, text: string) {
  const parts = (turn.parts ??= legacyParts(turn));
  const last = parts.at(-1);
  if (last?.type === "thought") last.text += text;
  else parts.push({ type: "thought", text });
}

/** Keeps the reason on the answer and in the chat banner: the turn can then offer retry. */
export function markAnswerFailed(state: ChatState, assistant: AgentTurn, error: unknown): void {
  const message = error instanceof Error ? error.message : "Агент не ответил";
  state.error = message;
  assistant.failure = message;
}

/** How much streamed output a running call keeps in the chat; the final result is kept apart. */
const LIVE_OUTPUT_CHARS = 64_000;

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
    case "input": {
      const shown = inputsOf(assistant);
      const inputId = event.data.inputId;
      if (inputId) state.queue = state.queue.filter((item) => item.id !== inputId);
      // A replayed event removes the same queued message again but shows nothing new.
      if (inputId && shown.has(inputId)) return false;
      if (inputId) shown.add(inputId);
      (assistant.parts ??= legacyParts(assistant)).push({ type: "note", text: event.data.text });
      return true;
    }
    case "notice": {
      const parts = (assistant.parts ??= legacyParts(assistant));
      // An agent repeats a warning about its setup on every turn; one per answer is enough.
      const known = parts.some(
        (part) =>
          part.type === "notice" &&
          part.title === event.data.title &&
          part.description === event.data.description,
      );
      if (known) return false;
      parts.push({
        type: "notice",
        severity: event.data.severity,
        title: event.data.title,
        ...(event.data.description ? { description: event.data.description } : {}),
      });
      return true;
    }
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
    case "judge": {
      const parts = (assistant.parts ??= legacyParts(assistant));
      const known = parts.some(
        (part) =>
          part.type === "judge" && part.tool === event.data.tool && part.at === event.data.at,
      );
      if (!known) parts.push({ type: "judge", ...event.data });
      return false;
    }
    case "question-request":
      state.questions.push(event.data);
      return false;
    case "secret-request":
      state.secrets.push(event.data);
      return false;
    case "text":
      assistant.text += event.data.text;
      appendText(assistant, event.data.text);
      return false;
    case "thought":
      appendThought(assistant, event.data.text);
      return false;
    case "tool":
      // A repeated call carries the input that completed later: update it, do not add a second one.
      const again = assistant.tools.find((item) => item.id === event.data.id);
      if (again) {
        if (again.status === "running") again.detail = summarize(event.data.input);
        again.input = summarize(event.data.input);
        if (event.data.kind) again.kind = event.data.kind;
        if (event.data.label) again.label = event.data.label;
        if (Array.isArray(event.data.paths) && event.data.paths.length)
          again.paths = event.data.paths;
        return false;
      }
      if (assistant.text.trim() && !assistant.text.endsWith("\n\n")) assistant.text += "\n\n";
      // Taken before the call is added: a turn without parts yet derives them from its tools.
      const parts = (assistant.parts ??= legacyParts(assistant));
      const timed = timesOf(assistant);
      const known = timed.get(event.data.id);
      const chip = {
        id: event.data.id,
        name: event.data.name,
        status: "running" as const,
        input: summarize(event.data.input),
        detail: summarize(event.data.input),
        ...(event.data.kind ? { kind: event.data.kind } : {}),
        ...(event.data.label ? { label: event.data.label } : {}),
        ...(Array.isArray(event.data.paths) && event.data.paths.length
          ? { paths: event.data.paths }
          : {}),
        startedAt: known?.startedAt ?? at,
        ...(known?.endedAt !== undefined ? { endedAt: known.endedAt } : {}),
        ...(event.data.parent ? { parent: event.data.parent } : {}),
      };
      assistant.tools.push(chip);
      timed.set(chip.id, { startedAt: chip.startedAt, endedAt: chip.endedAt });
      parts.push({ type: "tool", id: event.data.id });
      return false;
    case "tool-output": {
      const chip = assistant.tools.find((item) => item.id === event.data.id);
      if (chip && chip.status === "running") {
        const output = `${chip.output ?? ""}${event.data.chunk}`;
        chip.output = output.length > LIVE_OUTPUT_CHARS ? output.slice(-LIVE_OUTPUT_CHARS) : output;
      }
      return false;
    }
    case "tool-result": {
      const chip = assistant.tools.find((item) => item.id === event.data.id);
      if (chip) {
        const timed = timesOf(assistant);
        const known = timed.get(chip.id);
        chip.status = event.data.error ? "error" : "done";
        chip.detail = event.data.error || summarize(event.data.output);
        chip.endedAt = known?.endedAt ?? at;
        // The final result replaces the streamed pieces: they were only for the run.
        chip.output = undefined;
        timed.set(chip.id, { startedAt: chip.startedAt, endedAt: chip.endedAt });
      }
      return false;
    }
    case "task": {
      const tasks = (assistant.tasks ??= []);
      const known = tasks.find((item) => item.id === event.data.id);
      // A background task reports in a later answer: carry over what the earlier one knew.
      const earlier = known
        ? undefined
        : (state.turns ?? [])
            .flatMap((turn) => turn.tasks ?? [])
            .findLast((item) => item.id === event.data.id);
      const task =
        known ??
        tasks[
          tasks.push({
            kind: "other",
            title: "",
            status: "running",
            background: false,
            ...earlier,
            ...event.data,
          }) - 1
        ]!;
      if (known) Object.assign(known, event.data);
      // What the task reports along the way becomes its progress log (no repeats, bounded).
      const line = event.data.summary || (event.data.lastTool && toolLabel(event.data.lastTool));
      if (line && task.log?.at(-1) !== line) task.log = [...(task.log ?? []), line].slice(-100);
      // The chat times the task itself: an adapter may report a duration, but not for every task.
      if (task.status === "running") {
        task.startedAt ??= at;
        task.endedAt = undefined;
      } else if (task.startedAt !== undefined && task.endedAt === undefined) task.endedAt = at;
      // Answer text may already be done while ACP still holds for children; drop `run` only when
      // nothing left needs the same stream for permissions or completion.
      if (assistant.run && answerEnded.has(assistant) && !holdsAnswerRun(assistant))
        assistant.run = undefined;
      return false;
    }
    case "project":
      ingest(event.data);
      return false;
    case "error":
      state.error = event.data.error;
      assistant.failure = event.data.error;
      assistant.failureInfo = event.data.failure;
      assistant.run = undefined;
      return false;
    case "done":
      assistant.stopped = event.data.stopped;
      answerEnded.add(assistant);
      // A foreground task cannot outlive the answer; a background one may and reports later,
      // unless the agent never reports (then its state is unknown once the answer is over).
      // Settle every turn: an earlier interrupted answer leaves rows this one must close.
      settleAnswerTasks([assistant, ...state.turns], at);
      // Keep `run` while hard-held background work still needs this stream (permissions / notify).
      if (!holdsAnswerRun(assistant)) assistant.run = undefined;
      return false;
    default:
      return false;
  }
}
