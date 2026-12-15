import { stripReadLineNumbers } from "@ai-projector/core/modules/agent-read/index.ts";
import { kimiBackgroundState } from "./background-state.ts";
import {
  extendPlainDialect,
  inputOf,
  shorten,
  type AcpDialect,
  type AcpTaskPatch,
  type AcpUpdate,
} from "../acp/index.ts";

/** A call that reads a file: its result is a numbered file body, not raw tool text. */
const readsFile = (update: AcpUpdate) =>
  update.kind === "read" || (typeof update.title === "string" && /^Reading\b/i.test(update.title));

/** A shell tool call (`Bash`): its `run_in_background` flag must never classify it as `Agent`. */
function isShellCall(update: AcpUpdate): boolean {
  const input = inputOf(update);
  return typeof input.command === "string" || update.kind === "execute";
}

/** Kimi's `Agent` tool: title is usually `Agent`, input carries the subagent fields. */
function agentInput(update: AcpUpdate) {
  if (isShellCall(update)) return undefined;
  const input = inputOf(update);
  const titled = update.title === "Agent";
  const background = input.run_in_background === true;
  const subagent =
    typeof input.subagent_type === "string"
      ? input.subagent_type
      : typeof input.resume === "string"
        ? "resume"
        : undefined;
  if (!titled && !background && subagent === undefined) return undefined;
  return {
    background,
    description:
      typeof input.description === "string" && input.description
        ? input.description
        : typeof input.resume === "string"
          ? `Resume ${input.resume}`
          : "Agent",
    ...(subagent ? { subagent } : {}),
    ...(typeof input.prompt === "string" && input.prompt ? { prompt: input.prompt } : {}),
    ...(typeof input.resume === "string" ? { resume: input.resume } : {}),
  };
}

/**
 * Kimi 2.7+ returns structured `[{ type: "text", text }]` arrays for detached Bash receipts,
 * which `kimi acp` serializes with `JSON.stringify` into the ACP content text.
 */
function unwrapReceiptText(output: string): string {
  const trimmed = output.trim();
  if (!trimmed.startsWith("[")) return output;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return output;
    const texts = parsed
      .map((item) => {
        const block = item as { type?: unknown; text?: unknown } | null;
        return block?.type === "text" && typeof block.text === "string" ? block.text : "";
      })
      .filter(Boolean);
    return texts.length ? texts.join("\n") : output;
  } catch {
    return output;
  }
}

/** Parsed result of Kimi's `WaitFor` tool (`wait_status: completed|timed_out|interrupted|no_tasks`). */
function waitForResult(output: string) {
  const text = unwrapReceiptText(output);
  const waitStatus = /(?:^|\n)wait_status:\s*(\S+)/i.exec(text)?.[1]?.toLowerCase();
  if (!waitStatus) return undefined;
  const taskId = /(?:^|\n)task_id:\s*(\S+)/i.exec(text)?.[1];
  const status = /(?:^|\n)status:\s*(\S+)/i.exec(text)?.[1]?.toLowerCase();
  const reason = /(?:^|\n)reason:\s*(\S+)/i.exec(text)?.[1]?.toLowerCase();
  return {
    waitStatus,
    ...(taskId ? { taskId } : {}),
    ...(status ? { status } : {}),
    ...(reason ? { reason } : {}),
  };
}

/** Parsed result of Kimi's `TaskStop` tool (`Wall time: ...`, `task_id: ...`, `status: killed|...`, `reason: ...`). */
function taskStopResult(output: string) {
  const text = unwrapReceiptText(output);
  if (/(?:^|\n)wait_status:/i.test(text) || /(?:^|\n)pid:\s*\d+/i.test(text)) return undefined;
  if (!/(?:^|\n)wall time:/i.test(text) || !/(?:^|\n)reason:/i.test(text)) return undefined;
  const taskId = /(?:^|\n)task_id:\s*(\S+)/i.exec(text)?.[1];
  const status = /(?:^|\n)status:\s*(\S+)/i.exec(text)?.[1]?.toLowerCase();
  if (!taskId || !status) return undefined;
  return { taskId, status };
}

/** Fields shared by Agent tool receipts (`status: running|completed|failed|lost|…`). */
function agentReceipt(output: string) {
  const text = unwrapReceiptText(output);
  const status = /(?:^|\n)status:\s*(\S+)/i.exec(text)?.[1]?.toLowerCase();
  if (!status) return undefined;
  const agentId = /(?:^|\n)agent_id:\s*(\S+)/i.exec(text)?.[1];
  const taskId = /(?:^|\n)task_id:\s*(\S+)/i.exec(text)?.[1];
  const subagent = /(?:^|\n)actual_subagent_type:\s*(\S+)/i.exec(text)?.[1];
  const description = /(?:^|\n)description:\s*(.+)/i.exec(text)?.[1]?.trim();
  return {
    status,
    ...(agentId ? { session: agentId } : {}),
    ...(taskId ? { taskId } : {}),
    ...(subagent ? { subagent } : {}),
    ...(description ? { description } : {}),
  };
}

/** A Bash receipt for a command detached from the foreground by Kimi's tool timeout or `run_in_background`. */
function bashReceipt(output: string) {
  const text = unwrapReceiptText(output);
  const taskId = /(?:^|\n)task_id:\s*(bash-[\w-]+)/i.exec(text)?.[1];
  const status = /(?:^|\n)status:\s*(\S+)/i.exec(text)?.[1]?.toLowerCase();
  if (!taskId || status !== "running") return undefined;
  // `WaitFor` and `TaskOutput` also print `task_id` and `status: running`; only the
  // initial receipt names the pid and promises an automatic notification.
  if (!/(?:^|\n)pid:\s*\d+/i.test(text)) return undefined;
  if (!/(?:^|\n)automatic_notification:\s*true/i.test(text)) return undefined;
  const description = /(?:^|\n)description:\s*(.+)/i.exec(text)?.[1]?.trim();
  return { taskId, ...(description ? { description } : {}) };
}

/** A task row title for a shell: Kimi prefixes detached command descriptions with `Bash: `. */
function shellTitle(description: string | undefined, command: string | undefined) {
  const title = description?.replace(/^Bash:\s*/i, "").trim() || command?.trim() || "Bash";
  return title.length > 200 ? `${title.slice(0, 200)}…` : title;
}

/** Map Kimi Agent receipt status onto a chat task status. */
function taskStatusOf(status: string): "running" | "done" | "error" | "stopped" | undefined {
  if (status === "running") return "running";
  if (status === "completed" || status === "done") return "done";
  if (status === "failed" || status === "error" || status === "timed_out") return "error";
  if (
    status === "lost" ||
    status === "killed" ||
    status === "cancelled" ||
    status === "terminated"
  ) {
    return "stopped";
  }
  return undefined;
}

/** Kimi can ask permission after end_turn; its local task records provide the final status. */
export function createKimiDialect(readTask = kimiBackgroundState()): AcpDialect {
  const reads = new Set<string>();
  const open = new Map<string, { background: boolean; description: string }>();
  const background = new Map<string, { taskId: string; deadline: number }>();
  /** Bash calls by tool id: whether the model asked for a background process, and its command. */
  const bash = new Map<string, { background: boolean; command?: string }>();
  /**
   * Kimi 2.7+ sets `completionHandoff = true` whenever a detached background task finishes or is
   * stopped (`TaskStop`) during an active turn, then ends the turn at the next `deferForRequest`
   * (after any remaining tool calls in the same step finish) so it can run an automatic `notify`
   * turn. Do not clear this flag on sibling tool calls or text chunks within the same turn.
   */
  let handoffPending = false;

  return extendPlainDialect({
    call(update, id) {
      if (readsFile(update)) reads.add(id);
      if (!bash.has(id) && isShellCall(update)) {
        const input = inputOf(update);
        bash.set(id, {
          background: input.run_in_background === true,
          ...(typeof input.command === "string" ? { command: input.command } : {}),
        });
      }
      const agent = agentInput(update);
      if (!agent || open.has(id)) return [];
      open.set(id, { background: agent.background, description: agent.description });
      const patch: AcpTaskPatch = {
        id,
        kind: "agent",
        title: agent.description,
        status: "running",
        background: agent.background,
        ...(agent.subagent && agent.subagent !== "resume" ? { subagent: agent.subagent } : {}),
        ...(agent.prompt ? { prompt: agent.prompt } : {}),
        ...(agent.resume ? { session: agent.resume } : {}),
        tool: id,
      };
      return [patch];
    },
    result(_update, id, output) {
      return reads.has(id) ? stripReadLineNumbers(output) : output;
    },
    speak() {
      return [];
    },
    needsFollowUp() {
      return handoffPending;
    },
    end(update, id, output) {
      const shell = bash.get(id);
      const shellReceipt = bashReceipt(output);
      bash.delete(id);
      if (shellReceipt) {
        open.delete(id);
        // A timeout-detached command must keep the ACP process alive until its native
        // record is terminal; an explicit `run_in_background` process may outlive the turn.
        background.set(id, { taskId: shellReceipt.taskId, deadline: Date.now() + 121 * 60_000 });
        return [
          {
            id,
            kind: "shell",
            title: shellTitle(shellReceipt.description, shell?.command),
            status: "running",
            background: true,
            ...(shell?.background ? { hold: false } : {}),
            tool: id,
          },
        ];
      }

      const wait = waitForResult(output);
      if (wait) {
        if (
          wait.waitStatus === "completed" ||
          (wait.waitStatus === "interrupted" && wait.reason === "steer")
        ) {
          handoffPending = true;
          if (wait.waitStatus === "completed" && wait.taskId) {
            for (const [bgId, entry] of background) {
              if (entry.taskId !== wait.taskId) continue;
              background.delete(bgId);
              open.delete(bgId);
              const status = (wait.status && taskStatusOf(wait.status)) || "done";
              return [{ id: bgId, status }];
            }
          }
        }
        return [];
      }

      const stopped = taskStopResult(output);
      if (stopped) {
        const status = taskStatusOf(stopped.status);
        if (status && status !== "running") {
          handoffPending = true;
          for (const [bgId, entry] of background) {
            if (entry.taskId !== stopped.taskId) continue;
            background.delete(bgId);
            open.delete(bgId);
            return [{ id: bgId, status }];
          }
        }
        return [];
      }

      // Kimi sends a second `tool_call_update` with the final output when a background Bash finishes
      // during the same turn: close the tracked shell task and mark the pending completion handoff.
      if (background.has(id) && !open.has(id)) {
        background.delete(id);
        handoffPending = true;
        const summary = shorten(output);
        return [
          {
            id,
            status: update.status === "failed" ? "error" : "done",
            ...(summary ? { summary } : {}),
          },
        ];
      }

      // Kimi 2.7+ ACP often omits the intermediate `status: running` receipt for `run_in_background`
      // Bash calls and only emits `tool_call_update` once the detached process actually finishes,
      // which still triggers `completionHandoff` at the end of the step.
      if (shell?.background) {
        handoffPending = true;
        return [];
      }

      const known = open.get(id);
      if (!known) return [];
      const receipt = agentReceipt(output);
      const fromReceipt = receipt ? taskStatusOf(receipt.status) : undefined;
      if (fromReceipt === "running") {
        if (receipt?.taskId)
          background.set(id, { taskId: receipt.taskId, deadline: Date.now() + 121 * 60_000 });
        return [
          {
            id,
            kind: "agent",
            title: receipt?.description ?? known.description,
            status: "running",
            background: true,
            ...(!receipt?.taskId ? { hold: false } : {}),
            ...(receipt?.subagent ? { subagent: receipt.subagent } : {}),
            ...(receipt?.session ? { session: receipt.session } : {}),
            ...(shorten(output) ? { summary: shorten(receipt?.description ?? output) } : {}),
            tool: id,
          },
        ];
      }
      open.delete(id);
      background.delete(id);
      const summary = shorten(output);
      const status = fromReceipt ?? (update.status === "failed" ? "error" : ("done" as const));
      return [
        {
          id,
          status,
          background: known.background,
          ...(receipt?.subagent ? { subagent: receipt.subagent } : {}),
          ...(receipt?.session ? { session: receipt.session } : {}),
          ...(summary ? { summary } : {}),
          ...(known.background || fromReceipt ? { tool: id } : {}),
        },
      ];
    },
    poll(sessionId) {
      const patches: AcpTaskPatch[] = [];
      for (const [id, { taskId, deadline }] of background) {
        const record = readTask(sessionId, taskId);
        const status = record && taskStatusOf(record.status);
        if (status && status !== "running") {
          patches.push({ id, status, ...(record?.endedAt ? { endedAt: record.endedAt } : {}) });
        } else if (Date.now() >= deadline) {
          patches.push({ id, status: "error", summary: "Kimi не записал итог фоновой задачи" });
        } else continue;
        background.delete(id);
        open.delete(id);
      }
      return patches;
    },
  });
}
