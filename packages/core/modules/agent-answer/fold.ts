import type { AnswerContent, AgentPart, AgentNotice, AnswerEvent } from "./content.ts";

/** The part for an agent notice, or `undefined` when the chat already shows the same one. */
function noticePart(turns: readonly AnswerContent[], notice: AgentNotice): AgentPart | undefined {
  // An agent repeats a warning about its setup on every turn; once per chat is enough.
  const known = turns.some((turn) =>
    turn.parts?.some(
      (part) =>
        part.type === "notice" &&
        part.title === notice.title &&
        part.description === notice.description,
    ),
  );
  if (known) return undefined;
  return {
    type: "notice",
    severity: notice.severity,
    title: notice.title,
    ...(notice.description ? { description: notice.description } : {}),
    ...(notice.source ? { source: notice.source } : {}),
  };
}
export function summarize(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.slice(0, 8000);
  try {
    const json = JSON.stringify(value, null, 2);
    if (json.length <= 8000) return json;
    if (typeof value === "object" && !Array.isArray(value)) {
      const trimmed = Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          typeof item === "string" && item.length > 3500 ? `${item.slice(0, 3500)}…` : item,
        ]),
      );
      const compact = JSON.stringify(trimmed, null, 2);
      if (compact.length <= 8000) return compact;
    }
    return json.slice(0, 8000);
  } catch {
    return "";
  }
}

/** Parts of a turn: the saved order, or text after tools for turns saved without one. */
export function legacyParts(turn: AnswerContent): AgentPart[] {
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
export function settleAnswerTasks(turns: readonly AnswerContent[], at: number): void {
  for (const turn of turns)
    for (const task of turn.tasks ?? [])
      if (task.status === "running" && (!task.background || task.untracked)) {
        task.status = "stopped";
        task.endedAt = at;
        if (task.untracked) task.summary ??= "Состояние после ответа неизвестно";
      }
}

/** Tracked background work that still needs the live run (permissions / notify after `done`). */
export function holdsAnswerRun(turn: AnswerContent): boolean {
  return (turn.tasks ?? []).some(
    (task) =>
      task.status === "running" &&
      task.background === true &&
      task.untracked !== true &&
      // Soft keep-alive (`hold: false`) does not need the answer stream after end_turn.
      task.hold !== false,
  );
}

type ToolTimes = { startedAt?: number; endedAt?: number };
/**
 * Times of the calls of each answer. A rejoin replays the answer into a cleared turn, and the
 * replay must not restart the clock of a call that was already timed before it.
 */
const toolTimes = new WeakMap<AnswerContent, Map<string, ToolTimes>>();

function timesOf(assistant: AnswerContent): Map<string, ToolTimes> {
  const known = toolTimes.get(assistant);
  if (known) return known;
  const times = new Map<string, ToolTimes>();
  toolTimes.set(assistant, times);
  return times;
}

/** Instructions already shown in each answer: a replayed event must not add its note twice. */
const shownInputs = new WeakMap<AnswerContent, Set<string>>();

/** `done` already arrived; `run` may still be kept for hard-held background work. */
const answerEnded = new WeakSet<AnswerContent>();

function inputsOf(assistant: AnswerContent): Set<string> {
  const known = shownInputs.get(assistant);
  if (known) return known;
  const ids = new Set<string>();
  shownInputs.set(assistant, ids);
  return ids;
}

/** Keeps the times of the calls already seen, then empties the answer for its replay. */
export function resetContent(assistant: AnswerContent) {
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
}

export function appendText(turn: AnswerContent, text: string) {
  const parts = (turn.parts ??= legacyParts({ ...turn, text: turn.text.slice(0, -text.length) }));
  const last = parts.at(-1);
  if (last?.type === "text") last.text += text;
  else parts.push({ type: "text", text });
}

export function appendThought(turn: AnswerContent, text: string) {
  const parts = (turn.parts ??= legacyParts(turn));
  const last = parts.at(-1);
  if (last?.type === "thought") last.text += text;
  else parts.push({ type: "thought", text });
}

/** How much streamed output a running call keeps in the chat; the final result is kept apart. */
const LIVE_OUTPUT_CHARS = 64_000;

export function applyAnswerEvent(
  assistant: AnswerContent,
  turns: readonly AnswerContent[],
  event: AnswerEvent,
  at = Date.now(),
  toolLabel: (name: string) => string = (name) => name,
): boolean {
  switch (event.event) {
    case "input": {
      const shown = inputsOf(assistant);
      const inputId = event.data.inputId;

      // A replayed event removes the same queued message again but shows nothing new.
      if (inputId && shown.has(inputId)) return false;
      if (inputId) shown.add(inputId);
      (assistant.parts ??= legacyParts(assistant)).push({ type: "note", text: event.data.text });
      return true;
    }
    case "notice": {
      const part = noticePart([...turns, assistant], event.data);
      if (!part) return false;
      (assistant.parts ??= legacyParts(assistant)).push(part);
      return true;
    }
    case "judge": {
      const parts = (assistant.parts ??= legacyParts(assistant));
      const known = parts.some(
        (part) =>
          part.type === "judge" && part.tool === event.data.tool && part.at === event.data.at,
      );
      if (!known) parts.push({ type: "judge", ...event.data });
      return false;
    }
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
        : turns.flatMap((turn) => turn.tasks ?? []).findLast((item) => item.id === event.data.id);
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
    case "done":
      // Some adapters send only the final answer or replace a partial text.
      // Keep separate text blocks around intervening tools and user inputs.
      if (event.data.text && event.data.text !== assistant.text) {
        const blocks = assistant.parts?.filter((part) => part.type === "text") ?? [];
        assistant.text = event.data.text;
        if (!blocks.length) appendText(assistant, assistant.text);
        else if (blocks.length === 1) blocks[0]!.text = assistant.text;
      }
      answerEnded.add(assistant);
      // A foreground task cannot outlive the answer; a background one may and reports later,
      // unless the agent never reports (then its state is unknown once the answer is over).
      // Settle every turn: an earlier interrupted answer leaves rows this one must close.
      settleAnswerTasks([assistant, ...turns], at);
      // Keep `run` while hard-held background work still needs this stream (permissions / notify).
      if (!holdsAnswerRun(assistant)) assistant.run = undefined;
      return false;
  }
}
