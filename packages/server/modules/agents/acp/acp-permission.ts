import type { AgentRunOptions } from "../../agent/index.ts";
import { evaluateAgentGuards } from "../../agent-guards/index.ts";
import { contentText } from "./acp-content.ts";

interface PermissionOption {
  optionId?: string;
  kind?: string;
  _meta?: Record<string, unknown>;
}

const WARNING_LIMIT = 512;

/** Surfaces optional agent security warnings attached to `allow_always` (e.g. `agy.security.warning`). */
function securityWarning(option: PermissionOption | undefined): string | undefined {
  const raw = option?._meta?.["agy.security.warning"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entry = raw as { title?: unknown; message?: unknown };
  const message =
    (typeof entry.message === "string" && entry.message.trim()) ||
    (typeof entry.title === "string" && entry.title.trim()) ||
    "";
  if (!message) return undefined;
  return message.length > WARNING_LIMIT ? `${message.slice(0, WARNING_LIMIT - 3)}...` : message;
}

/** Longest readable preview sent with a permission request. */
const DETAIL_LIMIT = 8000;

/**
 * A readable preview of what the tool will change. ACP carries edits and MCP arguments in
 * `toolCall.content` (`diff`/`content` blocks), which the raw input does not show.
 */
export function toolCallDetail(toolCall: Record<string, unknown>): string | undefined {
  const content = Array.isArray(toolCall.content) ? toolCall.content : [];
  const parts = content
    .map((item) => {
      const block = item as {
        type?: string;
        content?: unknown;
        path?: string;
        oldText?: string | null;
        newText?: string | null;
      };
      if (block.type === "diff") return diffText(block);
      if (block.type === "content") return contentText(block.content);
      return "";
    })
    .filter(Boolean);
  if (!parts.length) return undefined;
  return parts.join("\n\n").slice(0, DETAIL_LIMIT);
}

function diffText(block: {
  path?: string;
  oldText?: string | null;
  newText?: string | null;
}): string {
  const path = block.path ?? "файл";
  const removed = String(block.oldText ?? "")
    .split("\n")
    .map((line) => `-${line}`);
  const added = String(block.newText ?? "")
    .split("\n")
    .map((line) => `+${line}`);
  return [`--- ${path}`, `+++ ${path}`, ...removed, ...added].join("\n");
}

/** Prefer one-time allow/reject; `allow_always` only when the user chose "always". */
export async function decidePermission(
  options: AgentRunOptions,
  params: Record<string, unknown>,
  /** Agent-specific command source; absent reads `rawInput.command`. */
  shellCommand?: (toolCall: Record<string, unknown>) => string,
  agentId = "acp",
  permissionInput?: (params: Record<string, unknown>) => unknown,
): Promise<unknown> {
  const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
  const list = Array.isArray(params.options) ? (params.options as PermissionOption[]) : [];
  const allowOnce = list.find((item) => item.kind === "allow_once");
  const allowAlways = list.find((item) => item.kind === "allow_always");
  const allow = allowOnce ?? allowAlways;
  if (!options.approve || !allow) return { outcome: { outcome: "cancelled" } };
  const kind = typeof toolCall.kind === "string" ? toolCall.kind.toLowerCase() : "";
  // Keep the kind as the tool name: the title would repeat the command in the card.
  const tool = kind === "execute" ? "bash" : kind === "edit" ? "edit" : kind || "tool";
  const input = (permissionInput?.(params) ?? toolCall.rawInput ?? {}) as Record<string, unknown>;
  const rawTitle = typeof toolCall.title === "string" ? toolCall.title : "";
  // The adapter may name the command; otherwise the shared path reads `rawInput.command`.
  const fromAdapter = kind === "execute" && shellCommand ? shellCommand(toolCall) : "";
  const adapterCommand = typeof fromAdapter === "string" ? fromAdapter.trim() : "";
  const rawCommand = typeof input.command === "string" && input.command.trim() ? input.command : "";
  const command = adapterCommand || rawCommand;
  const preview = toolCallDetail(toolCall);
  const commandLine = `$ ${command}`;
  // Command first (an allowlist note alone says nothing), without repeating the command itself.
  const note =
    command && (preview?.trim() === commandLine || preview?.trim() === command.trim())
      ? ""
      : preview;
  const warning = securityWarning(allowAlways);
  const detailParts =
    kind === "execute" && command
      ? [commandLine, note, warning]
      : [preview ?? (command ? commandLine : undefined), warning];
  const detail = detailParts.filter(Boolean).join("\n\n").slice(0, DETAIL_LIMIT) || undefined;
  const title = kind === "execute" ? "Выполнить команду в оболочке" : rawTitle || undefined;
  const effectiveInput = command && input.command !== command ? { ...input, command } : input;
  const guardOutcome = await evaluateAgentGuards({
    agent: agentId,
    tool,
    input: effectiveInput,
    cwd: options.cwd,
    projectId: options.projectId,
    signal: options.abort,
  });
  if (guardOutcome.decision === "deny") {
    const reject =
      list.find((item) => item.kind === "reject_once") ??
      list.find((item) => item.kind === "reject_always");
    if (!reject?.optionId) return { outcome: { outcome: "cancelled" } };
    return { outcome: { outcome: "selected", optionId: reject.optionId } };
  }
  const guardNote =
    guardOutcome.decision === "ask" && guardOutcome.reason
      ? `Охранник (${guardOutcome.source}): ${guardOutcome.reason}`
      : undefined;
  const fullDetail =
    [detail, guardNote].filter(Boolean).join("\n\n").slice(0, DETAIL_LIMIT) || undefined;
  const answer = await options
    .approve({
      tool,
      input: effectiveInput,
      ...(title ? { title } : {}),
      detail: fullDetail,
      persistent: !!allowAlways,
    })
    .catch(() => false);
  if (answer === false) {
    const reject =
      list.find((item) => item.kind === "reject_once") ??
      list.find((item) => item.kind === "reject_always");
    if (!reject?.optionId) return { outcome: { outcome: "cancelled" } };
    return { outcome: { outcome: "selected", optionId: reject.optionId } };
  }
  const chosen = answer === "always" ? (allowAlways ?? allowOnce) : (allowOnce ?? allowAlways);
  if (!chosen?.optionId) return { outcome: { outcome: "cancelled" } };
  return { outcome: { outcome: "selected", optionId: chosen.optionId } };
}
