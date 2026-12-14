import type { AgentRunOptions } from "./api.ts";

const text = (value: unknown, limit: number) =>
  typeof value === "string" ? value.slice(0, limit) : "";

function subagentOf(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim() && value !== "unspecified") return value;
  if (value && typeof value === "object" && "custom" in value) {
    const custom = (value as { custom?: unknown }).custom;
    if (typeof custom === "string" && custom.trim()) return custom;
  }
  return undefined;
}

/** `cursor/task`: the subagent finished; the dialect already opened the task on the tool call. */
export async function reportCursorTask(
  options: AgentRunOptions,
  params: Record<string, unknown>,
): Promise<unknown> {
  const id = text(params.toolCallId, 200);
  if (!id) return {};
  const subagent = subagentOf(params.subagentType);
  const title = text(params.description, 500) || subagent || "задача";
  const prompt = text(params.prompt, 2000);
  const duration = typeof params.durationMs === "number" ? params.durationMs : undefined;
  const rawModel = text(params.model, 200).trim();
  const model = rawModel && !/^(default|unspecified)$/i.test(rawModel) ? rawModel : "";
  const rawEffort = (
    text(params.effort, 80) ||
    text(params.reasoning_effort, 80) ||
    text(params.reasoningEffort, 80)
  ).trim();
  const effort =
    rawEffort && !/^(off|none|false|default|unspecified)$/i.test(rawEffort) ? rawEffort : "";
  const knobs = [effort, params.fast === true || params.fast === "true" ? "fast" : ""].filter(
    Boolean,
  );
  options.emit("task", {
    id,
    kind: "agent",
    title,
    status: "done",
    background: false,
    ...(subagent ? { subagent } : {}),
    ...(model ? { model } : {}),
    ...(knobs.length ? { params: knobs.join(" · ") } : {}),
    ...(prompt ? { prompt } : {}),
    ...(duration !== undefined ? { durationMs: duration } : {}),
  });
  return {};
}
