import { COMMIT_MESSAGE_ROLE } from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import type { ListenerState } from "../api/roles.ts";
import type { AgentTargetValue } from "./target-select.ts";

export const SERVICE_ICONS: Record<string, string> = {
  doctor: "stethoscope",
  lens: "eye",
  judge: "scale",
  listener: "mic",
  "commit-message": "git-commit",
};

export function serviceSubtitle(
  role: { id: string; media?: unknown },
  target: AgentTargetValue,
  routers?: readonly AgentRouter[],
  listener?: ListenerState | null,
): string {
  if (target.kind === "router") {
    const router = routers?.find((item) => item.id === target.id);
    return router ? `Роутер · ${router.name}` : `Роутер (${target.id})`;
  }
  if (target.kind === "default") {
    if (role.media) return listener?.model ? `Авто · ${listener.model}` : "Автоматически";
    if (role.id === COMMIT_MESSAGE_ROLE) return "По умолчанию";
    return "Как в чате";
  }
  if (target.kind === "role") return target.id;
  const colon = target.value.indexOf(":");
  return colon > 0 ? target.value.slice(colon + 1) : target.value;
}

/** Whether the card has something to reset: a saved choice, its context or an unsaved edit. */
export function canResetServiceRole(
  role: { id: string; routerId?: string; selection?: { provider?: string }; prompt?: string },
  drafts: Record<string, AgentTargetValue>,
  prompts: Record<string, string>,
): boolean {
  return (
    !!role.routerId ||
    !!role.selection?.provider ||
    !!role.prompt ||
    drafts[role.id] !== undefined ||
    prompts[role.id] !== undefined
  );
}
