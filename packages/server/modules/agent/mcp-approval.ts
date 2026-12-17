import type { AgentCommandCall } from "@ai-projector/core/modules/ide/index.ts";
import { commandIsSafe } from "@ai-projector/core/modules/ide/index.ts";
import { evaluateAgentGuards } from "../agent-guards/index.ts";
import { hotState } from "../hot-state/index.ts";
import type { ApprovalAnswer, ApprovalRequest } from "./command-bridge.ts";

interface McpApproval {
  approve: (request: ApprovalRequest) => Promise<ApprovalAnswer>;
  agent: string;
  cwd?: string;
  projectId?: string;
  signal?: AbortSignal;
  trusting: boolean;
  remembered: Set<string>;
}

const approvals = hotState("projectorMcpApprovals", () => new Map<string, McpApproval>());

/** Shares the live run's judged approval with its separate built-in MCP process. */
export function registerAgentMcpApproval(
  runId: string,
  options: Omit<McpApproval, "remembered">,
): () => void {
  const entry = { ...options, remembered: new Set<string>() };
  approvals.set(runId, entry);
  return () => {
    if (approvals.get(runId) === entry) approvals.delete(runId);
  };
}

function detailOf(call: AgentCommandCall): string {
  const args =
    call.args && typeof call.args === "object" && Object.keys(call.args).length
      ? JSON.stringify(call.args, null, 2)
      : "";
  return [call.command, `scope: ${call.scope ?? ""}`, args].filter(Boolean).join("\n");
}

/**
 * Runs the same guards and judged approval as an agent-originated sensitive tool call. Resolves
 * `false` when the run has no approval of its own here, so the page asks with its own dialog.
 */
export async function approveAgentMcpCommand(
  runId: string,
  projectId: string,
  call: AgentCommandCall,
): Promise<boolean> {
  const registration = approvals.get(runId);
  if (!registration) return false;
  if (registration.projectId && registration.projectId !== projectId)
    throw new Error("Ход агента относится к другому проекту");
  if (call.operation !== "execute" || !call.command || !call.scope)
    throw new Error("Некорректный вызов команды Projector");
  const input = { command: call.command, scope: call.scope, args: call.args };
  const outcome = await evaluateAgentGuards({
    agent: registration.agent,
    tool: "execute_command",
    input,
    cwd: registration.cwd,
    projectId: registration.projectId,
    signal: registration.signal,
  });
  if (outcome.decision === "deny")
    throw new Error(
      `Охранник запретил вызов (${outcome.source ?? "guard"}): ${outcome.reason ?? "запрещено"}`,
    );
  if (
    registration.trusting ||
    registration.remembered.has(call.command) ||
    (outcome.decision === "pass" && commandIsSafe(call.command))
  )
    return true;
  const guardNote =
    outcome.decision === "ask" && outcome.reason
      ? `Охранник (${outcome.source}): ${outcome.reason}`
      : undefined;
  const answer = await registration.approve({
    tool: "execute_command",
    input,
    title: `Команда Projector: ${call.command}`,
    detail: [detailOf(call), guardNote].filter(Boolean).join("\n\n"),
    persistent: true,
  });
  if (!answer) throw new Error("Пользователь отклонил действие");
  if (answer === "always") registration.remembered.add(call.command);
  return true;
}
