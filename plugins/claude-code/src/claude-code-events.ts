import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEmitter, AgentTask, AgentTaskPatch } from "./api.ts";
import { claudeToolMeta } from "./tools.ts";

export const CLAUDE_LABEL = "Claude Code";

interface RawUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** Token counts of one request or of the whole answer, as the prompt cache sees them. */
function usageOf(raw: RawUsage | undefined) {
  return {
    input: raw?.input_tokens ?? 0,
    output: raw?.output_tokens ?? 0,
    cacheRead: raw?.cache_read_input_tokens ?? 0,
    cacheWrite: raw?.cache_creation_input_tokens ?? 0,
  };
}

function flattenContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content
    .map((part) => {
      if (part && typeof part === "object" && (part as { type?: string }).type === "text")
        return String((part as { text?: unknown }).text ?? "");
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function taskStatus(status: string): AgentTask["status"] {
  if (status === "completed") return "done";
  if (status === "failed") return "error";
  if (status === "killed") return "stopped";
  return "running";
}

/**
 * Translates Claude Code SDK messages into the chat's SSE events. Sub-agent output
 * (`parent_tool_use_id`) is shown as tool chips only, never as the answer text.
 */
export function createClaudeEventMapper(emit: AgentEmitter) {
  const toolNames = new Map<string, string>();
  const toolModels = new Map<string, string>();
  const streamed = new Set<string>();
  const thoughtStreamed = new Set<string>();
  let messageId = "";
  let text = "";
  let started = false;
  let failed = false;
  let sessionId = "";
  let sessionModel = "";
  // The first request of the answer shows what the resumed conversation found in the cache.
  let firstRequest: ReturnType<typeof usageOf> | undefined;

  const write = (chunk: string) => {
    text += chunk;
    emit("text", { text: chunk });
  };

  /** Tasks the panel shows as running; whatever is left when the process ends never reports. */
  const running = new Set<string>();
  /** Background subagents, commands and monitors that still work: the process must stay up for them to report. */
  let working = 0;
  /** The `done` of a result that came while background agents still work: sent when they are over. */
  let pendingDone: { text: string; added: never[]; costUsd?: number } | undefined;

  /** Subagents and background commands: each system message patches one row of the task panel. */
  function handleTask(message: SDKMessage & { type: "system" }) {
    const task = (patch: AgentTaskPatch) => {
      if (patch.status) {
        if (patch.status === "running") running.add(patch.id);
        else running.delete(patch.id);
      }
      emit("task", patch);
    };
    switch (message.subtype) {
      case "background_tasks_changed":
        // A level signal: the whole set of live tasks, so a missed start or end cannot leave it stale.
        // Background commands count too: their completion report wakes the agent, and closing the
        // input would kill the process before it can report.
        working = message.tasks.filter((item) => !item.ambient).length;
        return;
      case "task_started":
        if (message.skip_transcript || message.ambient) return;
        {
          const kind =
            message.task_type === "local_bash"
              ? "shell"
              : message.subagent_type || message.task_type === "local_agent"
                ? "agent"
                : "other";
          const named = (message as { model?: unknown }).model;
          const fromMessage = typeof named === "string" ? named.trim() : "";
          const fromTool = message.tool_use_id ? (toolModels.get(message.tool_use_id) ?? "") : "";
          const model = kind === "agent" ? fromMessage || fromTool || sessionModel : "";
          task({
            id: message.task_id,
            kind,
            title: message.description,
            status: "running",
            background: message.is_backgrounded === true,
            ...(message.subagent_type ? { subagent: message.subagent_type } : {}),
            ...(model ? { model } : {}),
            ...(message.prompt ? { prompt: message.prompt } : {}),
            ...(message.tool_use_id ? { tool: message.tool_use_id } : {}),
          });
        }
        return;
      case "task_progress":
        task({
          id: message.task_id,
          title: message.description,
          ...(message.summary ? { summary: message.summary } : {}),
          ...(message.last_tool_name ? { lastTool: message.last_tool_name } : {}),
          tools: message.usage.tool_uses,
          tokens: message.usage.total_tokens,
          durationMs: message.usage.duration_ms,
        });
        return;
      case "task_updated": {
        const { status, description, is_backgrounded: background, error } = message.patch;
        task({
          id: message.task_id,
          ...(status ? { status: taskStatus(status) } : {}),
          ...(description ? { title: description } : {}),
          ...(background === undefined ? {} : { background }),
          ...(error ? { summary: error } : {}),
        });
        return;
      }
      case "task_notification":
        if (message.skip_transcript || message.ambient) return;
        task({
          id: message.task_id,
          status:
            message.status === "completed"
              ? "done"
              : message.status === "failed"
                ? "error"
                : "stopped",
          ...(message.summary ? { summary: message.summary } : {}),
          ...(message.usage
            ? {
                tools: message.usage.tool_uses,
                tokens: message.usage.total_tokens,
                durationMs: message.usage.duration_ms,
              }
            : {}),
        });
        return;
      default:
        return;
    }
  }

  function handle(message: SDKMessage): void {
    switch (message.type) {
      case "system": {
        if (message.subtype !== "init") {
          handleTask(message);
          return;
        }
        sessionId = message.session_id;
        sessionModel = typeof message.model === "string" ? message.model : "";
        emit("session", { id: message.session_id, backend: "claude-code" });
        emit("status", {
          phase: "thinking",
          provider: CLAUDE_LABEL,
          model: message.model,
        });
        return;
      }
      case "stream_event": {
        if (message.parent_tool_use_id) return;
        const event = message.event;
        if (event.type === "message_start") {
          messageId = event.message.id;
          started = true;
          if (text && !text.endsWith("\n")) write("\n\n");
        } else if (
          event.type === "content_block_delta" &&
          event.delta.type === "thinking_delta" &&
          event.delta.thinking
        ) {
          thoughtStreamed.add(messageId);
          emit("thought", { text: event.delta.thinking });
        } else if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta" &&
          event.delta.text
        ) {
          streamed.add(messageId);
          write(event.delta.text);
        }
        return;
      }
      case "assistant": {
        started = true;
        if (!firstRequest && !message.parent_tool_use_id)
          firstRequest = usageOf(message.message.usage as RawUsage);
        const content = message.message.content;
        for (const block of Array.isArray(content) ? content : []) {
          if (block.type === "tool_use") {
            if (toolNames.has(block.id)) continue;
            const name = block.name;
            toolNames.set(block.id, name);
            const rawModel =
              block.input && typeof block.input === "object"
                ? (block.input as { model?: unknown }).model
                : undefined;
            const inputModel = typeof rawModel === "string" ? rawModel.trim() : "";
            if (inputModel && !/^(default|unspecified)$/i.test(inputModel))
              toolModels.set(block.id, inputModel);
            const meta = claudeToolMeta(name, block.input);
            emit("tool", {
              id: block.id,
              name,
              input: block.input,
              ...(meta.kind ? { kind: meta.kind } : {}),
              ...(meta.label ? { label: meta.label } : {}),
              ...(meta.paths?.length ? { paths: meta.paths } : {}),
              ...(message.parent_tool_use_id ? { parent: message.parent_tool_use_id } : {}),
            });
          } else if (
            block.type === "thinking" &&
            block.thinking &&
            !message.parent_tool_use_id &&
            !thoughtStreamed.has(message.message.id)
          ) {
            emit("thought", { text: block.thinking });
          } else if (
            block.type === "text" &&
            !message.parent_tool_use_id &&
            !streamed.has(message.message.id)
          ) {
            if (text && !text.endsWith("\n")) write("\n\n");
            write(block.text);
          }
        }
        return;
      }
      case "user": {
        const content = message.message.content;
        for (const block of Array.isArray(content) ? content : []) {
          if (block.type !== "tool_result") continue;
          const id = block.tool_use_id;
          const name = toolNames.get(id) ?? "tool";
          const output = flattenContent(block.content);
          if (block.is_error)
            emit("tool-result", { id, name, error: output || "Ошибка инструмента" });
          else emit("tool-result", { id, name, output });
        }
        return;
      }
      case "result": {
        if (message.usage)
          emit("usage", { ...usageOf(message.usage as RawUsage), first: firstRequest });
        if (message.subtype === "success" && !message.is_error) {
          const done = {
            text: (message.result || text).trim(),
            added: [] as never[],
            costUsd: message.total_cost_usd,
          };
          // Background agents report in a following answer of this same run: the chat stays busy.
          if (working > 0) {
            pendingDone = done;
            emit("status", { phase: "background" });
          } else {
            pendingDone = undefined;
            emit("done", done);
          }
        } else {
          pendingDone = undefined;
          failed = true;
          const errors = "errors" in message && Array.isArray(message.errors) ? message.errors : [];
          const reason =
            message.subtype === "success"
              ? message.result
              : message.subtype === "error_max_turns"
                ? "Достигнут лимит шагов Claude Code"
                : errors.join("\n");
          // The status is the reliable signal: Claude's text often omits the code.
          const status =
            "api_error_status" in message && typeof message.api_error_status === "number"
              ? message.api_error_status
              : undefined;
          emit("error", {
            error: reason || "Claude Code завершился с ошибкой",
            ...(status === undefined ? {} : { status }),
            ...(typeof message.subtype === "string" ? { code: message.subtype } : {}),
          });
        }
        return;
      }
      default:
        return;
    }
  }

  return {
    handle,
    /** Background tasks still working: the agent process has to be kept alive for them. */
    get working() {
      return working;
    },
    /**
     * The process is going away: what still ran in the panel will never report, and the answer
     * held back for background agents is delivered.
     */
    finish() {
      for (const id of running)
        emit("task", {
          id,
          status: "stopped",
          summary: "Процесс агента завершился до отчёта о задаче",
        });
      running.clear();
      if (pendingDone) emit("done", pendingDone);
      pendingDone = undefined;
    },
    /** No assistant output yet: the request failed before the model answered. */
    get started() {
      return started;
    },
    get failed() {
      return failed;
    },
    get sessionId() {
      return sessionId;
    },
  };
}
