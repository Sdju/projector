import { COMMIT_MESSAGE_ROLE } from "@ai-projector/core/modules/agent-role/index.ts";
import type { ListenerState } from "../api/roles.ts";

export const SERVICE_ICONS: Record<string, string> = {
  doctor: "stethoscope",
  lens: "eye",
  judge: "scale",
  listener: "mic",
  "commit-message": "git-commit",
};

export function serviceSubtitle(
  role: { id: string; media?: unknown },
  provider: string,
  listener?: ListenerState | null,
): string {
  if (!provider) {
    if (role.media) return listener?.model ? `Авто · ${listener.model}` : "Автоматически";
    if (role.id === COMMIT_MESSAGE_ROLE) return "По умолчанию";
    return "Как в чате";
  }
  const colon = provider.indexOf(":");
  return colon > 0 ? provider.slice(colon + 1) : provider;
}

/** Whether the card has something to reset: a saved choice, its context or an unsaved edit. */
export function canResetServiceRole(
  role: { id: string; selection?: { provider?: string }; prompt?: string },
  drafts: Record<string, string>,
  prompts: Record<string, string>,
): boolean {
  return (
    !!role.selection?.provider ||
    !!role.prompt ||
    drafts[role.id] !== undefined ||
    prompts[role.id] !== undefined
  );
}
