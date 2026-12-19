import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import type { AgentProcessSpec } from "@ai-projector/core/modules/os/index.ts";
import type { AgentEventName, AgentRunHandle, AgentRunOptions } from "./backend.ts";
import {
  relayRequest,
  unrelayRequests,
  type ApprovalRequest,
  type CommandRequest,
} from "./command-bridge.ts";
import { runDirectory } from "./agent-runs.ts";
import { attachHosted, runnerFailure, startHosted } from "./hosted-process.ts";
import { registerInjector } from "./injection.ts";

const STDERR_LIMIT = 16_000;

/**
 * The answer of a hosted run: its runner (see `hosted-runner.ts`) keeps going while this server is
 * away, so the answer is followed through the host's trace. Questions for the user are relayed to
 * the client; the answers come back through `completeCommandRequest` and are written to the runner.
 * `injectable` is the message id a follow-up written during the answer is delivered to.
 */
export async function runHostedAgent(
  options: AgentRunOptions,
  handle: AgentRunHandle,
  launch: {
    runner: string;
    cwd: string;
    env: AgentProcessSpec["env"];
    /** Only the backend can identify which permissions can be shared across its runners. */
    approvalMemory?: (
      request: ApprovalRequest,
    ) => { allowed: boolean; remember(): void } | undefined;
  },
  injectable?: string,
): Promise<void> {
  const proc = handle.attach
    ? await attachHosted(handle.id)
    : await startHosted(
        handle.id,
        {
          command: process.execPath,
          args: [launch.runner, runDirectory(handle.id)],
          cwd: launch.cwd,
          env: launch.env,
          // A Node script with an absolute path needs no cmd.exe; its args may contain spaces.
          shell: false,
        },
        options.abort,
      );
  const relayedIds: string[] = [];
  const injections = new Map<string, (accepted: boolean) => void>();
  // An answer that arrives after the run ended has nothing to reach: it is dropped.
  const answer = (id: string, result: object) => {
    if (proc.stdin.writable) proc.stdin.write(`${JSON.stringify({ id, result })}\n`);
  };
  let reported = false;
  let stderr = "";
  proc.stderr.on("data", (chunk) => (stderr = (stderr + String(chunk)).slice(-STDERR_LIMIT)));
  const lines = createInterface({ input: proc.stdout });
  lines.on("line", (line) => {
    let message: {
      accepted?: boolean;
      event?: AgentEventName;
      data?: unknown;
      id?: string;
      method?: AgentEventName;
      params?: unknown;
    };
    try {
      message = JSON.parse(line);
    } catch {
      // Not a line the runner writes: nothing to show, and it must not take the server down.
      return;
    }
    if (message.id && typeof message.accepted === "boolean") {
      injections.get(message.id)?.(message.accepted);
      injections.delete(message.id);
    } else if (message.method && message.id !== undefined) {
      const id = String(message.id);
      if (
        message.method === "command-request" &&
        (options.serverCommands || options.commandOverlay) &&
        options.commands
      ) {
        void Promise.resolve()
          .then(() => options.commands!(message.params as CommandRequest))
          .then(
            (output) => answer(id, { output }),
            (error: unknown) =>
              answer(id, { error: error instanceof Error ? error.message : String(error) }),
          );
      } else {
        const memory =
          message.method === "permission-request" && message.params
            ? launch.approvalMemory?.(message.params as ApprovalRequest)
            : undefined;
        if (memory?.allowed) {
          answer(id, { output: { allow: true } });
          return;
        }
        relayedIds.push(id);
        relayRequest(id, (result) => {
          const output = result.output as { allow?: unknown; always?: unknown } | undefined;
          if (memory && !result.error && output?.allow === true && output.always === true) {
            memory.remember();
            // Only the server remembers. A surviving runner must ask again after a restart.
            answer(id, { output: { allow: true } });
          } else answer(id, result);
        });
        options.emit(message.method, message.params);
      }
    } else if (message.event) {
      if (message.event === "error") reported = true;
      options.emit(message.event, message.data);
    }
  });
  // A message the user adds during the answer goes to the runner's input.
  const unregister = injectable
    ? registerInjector(injectable, (text, inputId) => {
        if (!proc.stdin.writable) return false;
        const id = randomUUID();
        return new Promise<boolean>((resolve) => {
          injections.set(id, resolve);
          proc.stdin.write(
            `${JSON.stringify({ id, method: "inject", params: { messageId: injectable, text, inputId } })}\n`,
          );
        });
      })
    : undefined;
  const stop = () => void proc.terminate().catch(() => {});
  options.abort?.addEventListener("abort", stop, { once: true });
  if (options.abort?.aborted) stop();
  try {
    await new Promise<void>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("close", (code: number | null, signal: string | null) => {
        // A runner that crashed before it could report (a module that fails to load, a kill) leaves
        // only its exit and stderr; a stop by the user or a takeover by a newer server is no failure.
        const crashed = (code !== null && code !== 0) || signal !== null;
        if (crashed && !reported && !options.abort?.aborted)
          reject(new Error(runnerFailure(code, signal, stderr)));
        else resolve();
      });
    });
  } finally {
    options.abort?.removeEventListener("abort", stop);
    unregister?.();
    for (const resolve of injections.values()) resolve(false);
    injections.clear();
    unrelayRequests(relayedIds);
    lines.close();
  }
}
