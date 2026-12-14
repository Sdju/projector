import { makeFailure, type AgentCommand, type AgentEmitter } from "../../agent/index.ts";
import { createBackgroundHold } from "./acp-background-hold.ts";
import {
  hasTaskKnobs,
  mergeTaskRun,
  taskRunFields,
  taskRunFromUnknown,
} from "@ai-projector/core/modules/agent-task/index.ts";
import {
  createPlainDialect,
  inputOf,
  isOver,
  readNotice,
  type AcpCompaction,
  type AcpDialect,
  type AcpNotice,
  type AcpStreamFailure,
  type AcpTaskPatch,
} from "./acp-dialect.ts";

export { createAcpReplayCollector } from "./acp-replay.ts";

import { contentText, toolOutput } from "./acp-content.ts";

/**
 * The slash commands of an `available_commands_update` (or of `session/new` in ACP v2) as the
 * chat knows them. The list is a full snapshot, so the caller replaces whatever it had.
 */
export function availableCommands(list: unknown, withheld?: readonly string[]): AgentCommand[] {
  const blocked = withheld?.length ? new Set(withheld.map((name) => name.toLowerCase())) : null;
  const commands = Array.isArray(list) ? list : [];
  return commands.flatMap((item) => {
    const { name, description, input } = item as {
      name?: unknown;
      description?: unknown;
      input?: { hint?: unknown } | null;
    };
    if (typeof name !== "string" || !name) return [];
    if (blocked?.has(name.toLowerCase())) return [];
    return [
      {
        name,
        ...(typeof description === "string" && description ? { description } : {}),
        ...(typeof input?.hint === "string" ? { hint: input.hint } : {}),
      },
    ];
  });
}

/** ACP stop reasons are a short code; the chat shows a readable sentence. */
export function stopReasonError(stopReason: unknown): string {
  if (stopReason === "max_tokens") return "Достигнут лимит ответа агента";
  if (stopReason === "max_turn_requests") return "Достигнут лимит шагов агента";
  if (stopReason === "refusal") return "Агент отказался выполнять запрос";
  return "Агент завершился с ошибкой";
}

/**
 * Translates ACP `session/update` notifications into the chat's SSE events. Text chunks stream
 * into the answer; tool calls become chips that resolve on their `tool_call_update`.
 */
export function createAcpEventMapper(
  emit: AgentEmitter,
  label: string,
  dialect: AcpDialect = createPlainDialect(),
  options: {
    /** The run is a `/compact` command: its summary is the answer, not just a note. */
    compactCommand?: boolean;
    sessionId?: () => string;
    withheldCommands?: readonly string[];
  } = {},
) {
  let text = "";
  let model = "";
  /** Effort / flags of the parent session: a subagent inherits them when it does not name its own. */
  let runParams = "";
  /** Subagent tasks that already received their opening run; later patches must not overwrite it with the parent's. */
  const openedAgents = new Set<string>();
  /** An error the agent printed before the answer started; a real chunk cancels it. */
  let printedFailure: AcpStreamFailure | undefined;
  let failureReported = false;
  const toolNames = new Map<string, string>();
  /** Notices of a session still opening: they may speak of controls not yet applied. */
  let heldNotices: AcpNotice[] | undefined;
  let modelId = "";
  const showNotice = (notice: AcpNotice) => {
    const shown = dialect.notice ? dialect.notice(notice, modelId) : notice;
    if (shown) emit("notice", { ...shown, source: label });
  };
  const background = createBackgroundHold();
  const reportFailure = (failure: AcpStreamFailure) => {
    if (failureReported) return;
    failureReported = true;
    printedFailure = undefined;
    const info = makeFailure({
      message: failure.message,
      code: failure.code ?? null,
      class: failure.class,
      retryable: failure.retryable,
    });
    emit("error", { error: info.message, failure: info });
  };
  const poll = () => emitTasks(dialect.poll?.(options.sessionId?.() ?? "") ?? []);
  const emitTasks = (patches: AcpTaskPatch[], update?: Record<string, unknown>) => {
    for (const patch of patches) {
      const next = fillAgentRun(patch, update);
      background.track(next);
      // `hold: false` is also for the chat: soft keep-alive must not keep rejoining the run.
      emit("task", next);
    }
  };
  /** Opening patches of a subagent get a model/params from the tool, else from this session. */
  function fillAgentRun(patch: AcpTaskPatch, update?: Record<string, unknown>): AcpTaskPatch {
    if (patch.kind !== "agent") return patch;
    const first = !openedAgents.has(patch.id);
    openedAgents.add(patch.id);
    const rawInput = update ? { ...inputOf(update), _meta: update._meta } : undefined;
    const fromInput = rawInput ? taskRunFromUnknown(rawInput) : {};
    const explicit = mergeTaskRun({ model: patch.model, params: patch.params }, fromInput);
    if (!first) return { ...patch, ...taskRunFields(explicit) };
    const fallback =
      explicit.model || explicit.params || hasTaskKnobs(rawInput)
        ? { model }
        : { model, params: runParams };
    return {
      ...patch,
      ...taskRunFields(mergeTaskRun(explicit, fallback)),
    };
  }
  /** A compaction took the context away: show its progress and keep its result in the chat. */
  function applyCompaction(compaction: AcpCompaction): void {
    const inputId = compaction.id ? `compaction:${compaction.id}` : undefined;
    const note = (message: string) =>
      emit("input", { text: message, ...(inputId ? { inputId } : {}) });
    // The compaction is over; the answer (or the next step of it) goes on from here.
    const done = () => emit("status", { phase: "thinking", provider: label, model });
    if (compaction.status === "started") {
      emit("status", { phase: "compacting" });
      return;
    }
    if (compaction.status === "completed") {
      const summary = compaction.summary?.trim();
      if (options.compactCommand) {
        const answer = summary || "Контекст сжат.";
        text += answer;
        emit("text", { text: answer });
      } else note("Контекст сжат");
      done();
      return;
    }
    if (compaction.status === "cancelled") {
      note("Сжатие контекста отменено");
      done();
      return;
    }
    note(
      compaction.error
        ? `Не удалось сжать контекст: ${compaction.error}`
        : "Не удалось сжать контекст",
    );
    done();
  }

  function finishTool(
    update: Record<string, unknown>,
    id: string,
    name: string,
    sourceSession: string,
  ): void {
    const output = dialect.output(id) || toolOutput(update);
    emitTasks(dialect.end(update, id, output, sourceSession), update);
    const shown = dialect.result(update, id, output);
    if (update.status === "failed")
      emit("tool-result", { id, name, error: shown || "Ошибка инструмента" });
    else emit("tool-result", { id, name, output: shown });
  }

  /** Output that arrives while the call still runs: the chat shows it as it comes. */
  function streamOutput(update: Record<string, unknown>, id: string): void {
    if (isOver(update)) return;
    const chunk = dialect.outputChunk(update);
    if (chunk) emit("tool-output", { id, chunk });
  }

  function handleUpdate(sourceSession: string, update: Record<string, unknown>): void {
    dialect.observe?.(update, sourceSession);
    const mainSession = options.sessionId?.() ?? "";
    const isChildSession = Boolean(sourceSession && mainSession && sourceSession !== mainSession);
    const kind = update.sessionUpdate;
    const compaction = dialect.compaction(update);
    if (compaction) {
      if (!isChildSession) applyCompaction(compaction);
      return;
    }
    const notice = readNotice(update);
    if (notice) {
      if (heldNotices) heldNotices.push(notice);
      else showNotice(notice);
      return;
    }
    if (kind === "agent_message_chunk") {
      const chunk = contentText(update.content);
      if (!chunk) return;
      // Cursor prints a failed turn as an ordinary message; it is not part of the answer.
      if (!isChildSession) {
        const printed = dialect.streamError?.(update, chunk);
        if (printed) {
          if (text.trim()) reportFailure(printed);
          else printedFailure = printed;
          return;
        }
      }
      // What a subagent says is its progress, not part of the answer.
      const progress = dialect.chunk(update, chunk, sourceSession);
      if (progress) {
        emitTasks(progress);
        return;
      }
      if (isChildSession || dialect.inner(update, sourceSession)) return;
      /** A real answer after a printed error means the agent recovered from it. */
      printedFailure = undefined;
      emitTasks(dialect.speak());
      text += chunk;
      emit("text", { text: chunk });
      return;
    }
    if (kind === "available_commands_update") {
      if (isChildSession) return;
      emit("commands", {
        commands: availableCommands(update.availableCommands, options.withheldCommands),
      });
      return;
    }
    if (kind === "usage_update") {
      if (isChildSession) return;
      const { used, size, cost } = update as { used?: unknown; size?: unknown; cost?: unknown };
      if (typeof used === "number" && typeof size === "number" && size > 0) {
        const { amount, currency } = (cost ?? {}) as { amount?: unknown; currency?: unknown };
        emit("context", {
          used,
          size,
          ...(typeof amount === "number" && typeof currency === "string"
            ? { cost: { amount, currency } }
            : {}),
        });
      }
      return;
    }
    if (kind === "session_info_update") {
      if (isChildSession) return;
      const retry = dialect.retry(update);
      if (retry === null) emit("status", { phase: "thinking", provider: label, model });
      else if (retry)
        emit("status", {
          phase: "retrying",
          attempt: retry.attempt,
          ...(retry.delay !== undefined ? { delay: retry.delay } : {}),
          ...(retry.message ? { message: retry.message } : {}),
          provider: label,
          model,
        });
      return;
    }
    if (kind === "current_mode_update") {
      // Native title/mode live on the agent's session list; the chat keeps its own first-message title.
      return;
    }
    if (kind === "agent_thought_chunk") {
      emit("status", { phase: "thinking", provider: label, model });
      // A subagent's reasoning is not the answer's.
      const thought = contentText(update.content);
      if (thought && !isChildSession && !dialect.inner(update, sourceSession))
        emit("thought", { text: thought });
      return;
    }
    if (kind === "tool_call") {
      const id = String(update.toolCallId ?? "");
      if (!id) return;
      const { name, parent } = dialect.tool(update, sourceSession);
      toolNames.set(id, name);
      emit("tool", {
        id,
        name,
        input:
          update.rawInput && Object.keys(update.rawInput).length
            ? update.rawInput
            : { title: update.title, kind: update.kind },
        ...(typeof update.kind === "string" ? { kind: update.kind } : {}),
        ...(parent ? { parent } : {}),
      });
      emitTasks(dialect.call(update, id, sourceSession), update);
      streamOutput(update, id);
      if (update.status === "completed" || update.status === "failed")
        finishTool(update, id, name, sourceSession);
      return;
    }
    if (kind === "tool_call_update") {
      const id = String(update.toolCallId ?? "");
      const name = toolNames.get(id) ?? String(update.title || "tool");
      // The input often completes after the call began: show it once it is there.
      const input = update.rawInput;
      if (input && typeof input === "object" && Object.keys(input).length) {
        const { parent } = dialect.tool(update, sourceSession);
        emit("tool", {
          id,
          name,
          input,
          ...(typeof update.kind === "string" ? { kind: update.kind } : {}),
          ...(parent ? { parent } : {}),
        });
      }
      emitTasks(dialect.call(update, id, sourceSession), update);
      streamOutput(update, id);
      if (update.status === "completed" || update.status === "failed")
        finishTool(update, id, name, sourceSession);
    }
  }

  return {
    handleUpdate,
    /** The answer ended: commands still running will outlive it. */
    finish: () => {
      // An error-only answer has no text to show, so it becomes a failure with a retry.
      if (printedFailure && !text.trim()) reportFailure(printedFailure);
      printedFailure = undefined;
      emitTasks(dialect.finish());
    },
    setModel(name: string) {
      model = name;
    },
    /** The session's model and knobs: a subagent inherits them when its tool does not name its own. */
    setRun(run: { model?: string; params?: string }) {
      model = run.model ?? "";
      runParams = run.params ?? "";
    },
    /** Keeps notices back until `releaseNotices`, while the session opens. */
    holdNotices() {
      heldNotices ??= [];
    },
    /** Shows the held notices against `id`, the model the turn really runs on. */
    releaseNotices(id?: string) {
      if (id !== undefined) modelId = id;
      const held = heldNotices ?? [];
      heldNotices = undefined;
      for (const notice of held) showNotice(notice);
    },
    get text() {
      return text;
    },
    /** Count of background tasks that still block `connection.close` after the answer. */
    get pendingBackground() {
      return background.size;
    },
    /** The answer held a background task that can wake the agent into another step. */
    get hadBackground() {
      return background.held || dialect.needsFollowUp?.() === true;
    },
    /** Whether the hosted ACP process must outlive this connection (wait and/or keep-alive). */
    get keepsProcess() {
      return background.keepsProcess;
    },
    /**
     * Resolves when every holding background task has ended, or when `signal` aborts. The
     * connection must stay open so later `session/update` can clear the set.
     */
    pollBackground(): number {
      poll();
      return background.size;
    },
    stopBackground(summary: string): void {
      poll();
      emitTasks(background.pendingIds.map((id) => ({ id, status: "stopped", summary })));
    },
    waitBackground(signal?: AbortSignal): Promise<void> {
      if (background.size) poll();
      return background.wait(signal, poll);
    },
  };
}
