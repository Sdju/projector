import { taskRunFromUnknown } from "@ai-projector/core/modules/agent-task/index.ts";
import type { AgentTask, AgentToolChip, AgentTurn } from "../model/types.ts";
import { formatElapsed } from "./elapsed.ts";
import { parseToolInput } from "./tool-input.ts";

/** A task with what the chat knows about it: the call that started it and the calls it made. */
export interface AgentTaskDetail {
  task: AgentTask;
  /** The call that started the task: its input is the assignment, its result the outcome. */
  call?: AgentToolChip;
  /** Calls the subagent made inside of itself. */
  calls: AgentToolChip[];
}

/** Tasks of the whole chat, once each; a background task of an earlier answer may still run. */
export function chatTasks(turns: AgentTurn[]): AgentTask[] {
  const byId = new Map<string, AgentTask>();
  for (const turn of turns) for (const task of turn.tasks ?? []) byId.set(task.id, task);
  return [...byId.values()];
}

/** What the bar above the input shows: the tasks of the latest answer and any still running. */
export function barTasks(turns: AgentTurn[]): AgentTask[] {
  const latest = new Set(
    turns.findLast((turn) => turn.role === "assistant")?.tasks?.map((t) => t.id),
  );
  return chatTasks(turns).filter((task) => task.status === "running" || latest.has(task.id));
}

export function taskDetail(turns: AgentTurn[], id: string): AgentTaskDetail | undefined {
  const task = chatTasks(turns).find((item) => item.id === id);
  if (!task) return undefined;
  const tools = turns.flatMap((turn) => turn.tools);
  const call = task.tool ? tools.find((tool) => tool.id === task.tool) : undefined;
  return {
    task,
    call,
    calls: call ? tools.filter((tool) => tool.parent === call.id) : [],
  };
}

/**
 * How long a task took, or has been taking: the adapter's duration if it reports one, otherwise
 * the time since the chat first saw it run.
 */
export function taskElapsed(task: AgentTask, now: number): string {
  const reported = task.durationMs ?? 0;
  if (task.status === "running") {
    const live = task.startedAt ? Math.max(reported, now - task.startedAt) : reported;
    return live ? formatElapsed(live) : "";
  }
  if (reported) return formatElapsed(reported);
  if (task.startedAt !== undefined && task.endedAt !== undefined)
    return formatElapsed(task.endedAt - task.startedAt);
  return "";
}

/** Agent, model and knobs as the row shows them; the tool input fills blanks of older tasks. */
export function resolveTaskRun(
  task: Pick<AgentTask, "subagent" | "model" | "params">,
  input?: string,
) {
  const parsed = input ? taskRunFromUnknown(parseToolInput(input)) : {};
  return {
    ...(task.subagent ? { subagent: task.subagent } : {}),
    ...(task.model || parsed.model ? { model: task.model || parsed.model } : {}),
    ...(task.params || parsed.params ? { params: task.params || parsed.params } : {}),
  };
}

export function taskRunParts(run: {
  subagent?: string;
  model?: string;
  params?: string;
}): string[] {
  return [
    run.subagent ? `агент: ${run.subagent}` : "",
    run.model ? `модель: ${run.model}` : "",
    run.params ?? "",
  ].filter(Boolean);
}

export const taskStatusLabel = {
  running: "Выполняется",
  done: "Готово",
  error: "Ошибка",
  stopped: "Остановлено",
} as const;

/** One line of a task's report for the compact row: markdown syntax only adds noise there. */
export function taskSummaryLine(text: string | undefined): string {
  return (text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** One line for the tab readout of the built-in agent. */
export function taskReadout(detail: AgentTaskDetail): string {
  const { task, call, calls } = detail;
  const run = resolveTaskRun(task, call?.input);
  return [
    `${task.title || "Задача"} — ${taskStatusLabel[task.status]}`,
    run.subagent ? `Субагент: ${run.subagent}` : "",
    run.model ? `Модель: ${run.model}` : "",
    run.params ? `Параметры: ${run.params}` : "",
    call?.input ? `Задание: ${call.input.slice(0, 1000)}` : "",
    calls.length ? `Вызовы: ${calls.map((c) => `${c.name} — ${c.status}`).join("; ")}` : "",
    task.summary ? `Итог: ${task.summary}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
