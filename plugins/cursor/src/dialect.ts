import type { AcpDialect, AcpTaskPatch, AcpUpdate, PluginCodeApi } from "./api.ts";
import { cursorStreamError } from "./errors.ts";

const SUBAGENT_TOOLS = new Set(["task", "spawn_subagent", "agent"]);
const AWAIT_TOOLS = new Set(["get_command_or_subagent_output"]);
const KILL_TOOLS = new Set(["kill_command_or_subagent"]);

const decoder = new TextDecoder();

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parentOf(update: AcpUpdate): string | undefined {
  const meta = recordOf(update._meta);
  for (const value of [
    update.parentToolCallId,
    meta?.parentToolCallId,
    meta?.parent,
    meta?.taskCallId,
    update.taskCallId,
  ])
    if (typeof value === "string" && value.trim()) return value;
  return undefined;
}

function subagentOf(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim() && value !== "unspecified") return value.trim();
  if (value && typeof value === "object" && "custom" in value) {
    const custom = (value as { custom?: unknown }).custom;
    if (typeof custom === "string" && custom.trim()) return custom.trim();
  }
  return undefined;
}

function xaiToolName(update: AcpUpdate): string {
  const meta = recordOf(update._meta);
  const tool = recordOf(meta?.["x.ai/tool"]);
  return typeof tool?.name === "string" ? tool.name.trim().toLowerCase() : "";
}

function toolKeyOf(update: AcpUpdate): string {
  const metaName = xaiToolName(update);
  if (metaName) return metaName;
  return typeof update.title === "string" ? update.title.trim().toLowerCase() : "";
}

function toolNameOf(update: AcpUpdate): string {
  const title = typeof update.title === "string" ? update.title : "";
  const kind = typeof update.kind === "string" ? update.kind : "";
  return title || kind || "tool";
}

function isShellCall(update: AcpUpdate, input: Record<string, unknown>): boolean {
  if (update.kind === "execute") return true;
  if (typeof input.command === "string") return true;
  return toolKeyOf(update) === "run_terminal_command";
}

function bashRawOutput(update: AcpUpdate): string {
  const raw = recordOf(update.rawOutput);
  if (!raw || raw.type !== "Bash") return "";
  if (typeof raw.output_for_prompt === "string" && raw.output_for_prompt)
    return raw.output_for_prompt;
  if (Array.isArray(raw.output) && raw.output.length) {
    const bytes = raw.output.filter((item): item is number => typeof item === "number");
    if (bytes.length) return decoder.decode(Uint8Array.from(bytes));
  }
  return "";
}

function backgroundStartedOf(update: AcpUpdate) {
  const raw = recordOf(update.rawOutput);
  if (!raw || raw.type !== "BackgroundTaskStarted") return undefined;
  const taskId = typeof raw.task_id === "string" ? raw.task_id.trim() : "";
  const taskType = typeof raw.task_type === "string" ? raw.task_type.trim().toLowerCase() : "";
  const command = typeof raw.command === "string" ? raw.command.trim() : "";
  const summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
  return { taskId, taskType, command, summary };
}

function taskIdsOf(input: Record<string, unknown>): string[] {
  const ids: string[] = [];
  for (const key of ["task_id", "taskId"] as const) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) ids.push(value.trim());
  }
  if (Array.isArray(input.task_ids)) {
    for (const item of input.task_ids)
      if (typeof item === "string" && item.trim()) ids.push(item.trim());
  }
  return ids;
}

/** Nested calls, subagents and backgrounded commands become the chat's task list. */
export function createCursorDialect(api: PluginCodeApi): AcpDialect {
  const { extendPlainDialect, inputOf, shorten } = api.acp;
  const openSubagents = new Set<string>();
  const backgroundTasks = new Set<string>();
  const childSessions = new Map<string, string>();
  const childToolCounts = new Map<string, number>();
  const said = new Map<string, string>();
  const toolKeys = new Map<string, string>();
  const pendingTargets = new Map<string, string[]>();
  const streamed = new Map<string, string>();

  function parentIdOf(update: AcpUpdate, sessionId?: string): string | undefined {
    const direct = parentOf(update);
    if (direct) return direct;
    return sessionId ? childSessions.get(sessionId) : undefined;
  }

  function releaseChild(taskId: string): void {
    said.delete(taskId);
    childToolCounts.delete(taskId);
    for (const [child, parent] of childSessions) if (parent === taskId) childSessions.delete(child);
  }

  function taskOf(update: AcpUpdate) {
    const input = inputOf(update);
    if (isShellCall(update, input)) return undefined;
    const subagent = subagentOf(input.subagentType) ?? subagentOf(input.subagent_type);
    const key = toolKeyOf(update);
    const isSubagentTool = SUBAGENT_TOOLS.has(key);
    if (!subagent && !isSubagentTool) return undefined;
    const description = typeof input.description === "string" ? input.description.trim() : "";
    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    if (!subagent && !description && !prompt) return undefined;
    return {
      title: description || subagent || "задача",
      ...(subagent ? { subagent } : {}),
      ...(prompt ? { prompt } : {}),
    };
  }

  return extendPlainDialect({
    streamError: cursorStreamError,
    observe(update, sessionId) {
      if (!sessionId) return;
      const parent = parentOf(update);
      if (parent) childSessions.set(sessionId, parent);
    },
    tool(update, sessionId) {
      const parent = parentIdOf(update, sessionId);
      return {
        name: toolNameOf(update),
        ...(parent ? { parent } : {}),
      };
    },
    inner: (update, sessionId) => parentIdOf(update, sessionId) !== undefined,
    chunk(update, text, sessionId) {
      const parent = parentIdOf(update, sessionId);
      if (!parent) return undefined;
      const all = (said.get(parent) ?? "") + text;
      said.set(parent, all);
      const summary = shorten(all);
      return summary ? [{ id: parent, summary }] : [];
    },
    call(update, id, sessionId) {
      const key = toolKeyOf(update);
      if (key && !toolKeys.has(id)) toolKeys.set(id, key);
      const effectiveKey = toolKeys.get(id) || key;
      if (AWAIT_TOOLS.has(effectiveKey) || KILL_TOOLS.has(effectiveKey)) {
        const ids = taskIdsOf(inputOf(update));
        if (ids.length) pendingTargets.set(id, ids);
      }
      const patches: AcpTaskPatch[] = [];
      const task = taskOf(update);
      if (task && !openSubagents.has(id) && update.sessionUpdate === "tool_call") {
        openSubagents.add(id);
        patches.push({
          id,
          kind: "agent",
          title: task.title,
          status: "running",
          background: false,
          tool: id,
          ...(task.subagent ? { subagent: task.subagent } : {}),
          ...(task.prompt ? { prompt: task.prompt } : {}),
        });
      }
      const parent = parentIdOf(update, sessionId);
      if (parent && update.sessionUpdate === "tool_call") {
        const count = (childToolCounts.get(parent) ?? 0) + 1;
        childToolCounts.set(parent, count);
        patches.push({ id: parent, tools: count, lastTool: toolNameOf(update) });
      }
      return patches;
    },
    outputChunk(update) {
      const id = typeof update.toolCallId === "string" ? update.toolCallId : "";
      if (!id) return "";
      const text = bashRawOutput(update);
      if (!text) return "";
      const prev = streamed.get(id) ?? "";
      if (text === prev) return "";
      streamed.set(id, text);
      if (!prev) return text;
      return text.startsWith(prev) ? text.slice(prev.length) : "";
    },
    end(update, id, output) {
      const input = inputOf(update);
      const bg = backgroundStartedOf(update);
      if (bg) {
        const taskId = bg.taskId || id;
        const wasSubagent = openSubagents.delete(id);
        backgroundTasks.add(taskId);
        const kind =
          bg.taskType === "bash" || (!wasSubagent && isShellCall(update, input))
            ? "shell"
            : "agent";
        const description = typeof input.description === "string" ? input.description.trim() : "";
        const title =
          description ||
          (bg.command ? shorten(bg.command) : "") ||
          (bg.summary ? shorten(bg.summary) : "") ||
          (kind === "shell" ? "Bash" : "задача");
        return [
          {
            id: taskId,
            kind,
            title,
            status: "running",
            background: true,
            hold: false,
            tool: id,
          },
        ];
      }

      streamed.delete(id);
      const key = toolKeys.get(id) || toolKeyOf(update);
      toolKeys.delete(id);
      const inputTargets = taskIdsOf(input);
      const targets = inputTargets.length ? inputTargets : (pendingTargets.get(id) ?? []);
      pendingTargets.delete(id);

      const patches: AcpTaskPatch[] = [];
      if (openSubagents.delete(id) || backgroundTasks.delete(id)) {
        const spoken = said.get(id) ?? "";
        const tools = childToolCounts.get(id);
        releaseChild(id);
        const summary = shorten(output) || shorten(spoken);
        patches.push({
          id,
          status: update.status === "failed" ? "error" : "done",
          ...(summary ? { summary } : {}),
          ...(tools ? { tools } : {}),
          tool: id,
        });
      }

      if (AWAIT_TOOLS.has(key) && !/\bstill running\b/i.test(output)) {
        const summary = shorten(output);
        for (const taskId of targets) {
          if (!backgroundTasks.delete(taskId)) continue;
          streamed.delete(taskId);
          patches.push({
            id: taskId,
            status: update.status === "failed" ? "error" : "done",
            ...(summary ? { summary } : {}),
          });
        }
      } else if (KILL_TOOLS.has(key) && update.status !== "failed") {
        for (const taskId of targets) {
          if (!backgroundTasks.delete(taskId)) continue;
          streamed.delete(taskId);
          patches.push({ id: taskId, status: "stopped" });
        }
      }

      return patches;
    },
    finish() {
      if (!openSubagents.size) return [];
      const patches: AcpTaskPatch[] = [...openSubagents].map((id) => ({ id, status: "done" }));
      openSubagents.clear();
      return patches;
    },
  });
}
