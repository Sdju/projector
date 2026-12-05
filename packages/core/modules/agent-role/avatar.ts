export const AGENT_ROLE_AVATAR_COLORS = [
  "neutral",
  "blue",
  "violet",
  "emerald",
  "amber",
  "rose",
  "cyan",
] as const;

export type AgentRoleAvatarColor = (typeof AGENT_ROLE_AVATAR_COLORS)[number];

/** Visual identity of a role: an emoji, a bundled icon with an accent tone, or an uploaded image. */
export type AgentRoleAvatar =
  | { kind: "emoji"; value: string; color?: AgentRoleAvatarColor }
  | { kind: "icon"; value: string; color?: AgentRoleAvatarColor }
  | { kind: "image"; value: string };

export const ROLE_AVATAR_FILE = /^[a-f0-9]{8,64}\.(png|jpg|jpeg|webp|gif)$/;
export const ROLE_AVATAR_ICON = /^[a-z][a-z0-9:-]{0,48}$/;
export const ROLE_DISPLAY_NAME_LIMIT = 60;
export const ROLE_AVATAR_EMOJI_LIMIT = 16;

/** Optional display/persona name shown in chats; empty means fall back to `name`. */
export function normalizeRoleDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const displayName = value.trim().slice(0, ROLE_DISPLAY_NAME_LIMIT);
  return displayName ? displayName : undefined;
}

function normalizeAvatarColor(value: unknown): AgentRoleAvatarColor | undefined {
  return typeof value === "string" &&
    (AGENT_ROLE_AVATAR_COLORS as readonly string[]).includes(value)
    ? (value as AgentRoleAvatarColor)
    : undefined;
}

/** Validates a role avatar; invalid values are dropped rather than breaking the role. */
export function normalizeRoleAvatar(value: unknown): AgentRoleAvatar | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const raw = typeof row.value === "string" ? row.value.trim() : "";
  if (!raw) return undefined;
  const color = normalizeAvatarColor(row.color);
  if (row.kind === "emoji") {
    const emoji = raw.slice(0, ROLE_AVATAR_EMOJI_LIMIT);
    return emoji ? { kind: "emoji", value: emoji, ...(color ? { color } : {}) } : undefined;
  }
  if (row.kind === "icon") {
    return ROLE_AVATAR_ICON.test(raw)
      ? { kind: "icon", value: raw, ...(color ? { color } : {}) }
      : undefined;
  }
  if (row.kind === "image") {
    return ROLE_AVATAR_FILE.test(raw) ? { kind: "image", value: raw } : undefined;
  }
  return undefined;
}

/** Name shown to the user in chat messages, tabs and panels. */
export function roleDisplayName(role: { name: string; displayName?: string }): string {
  return role.displayName?.trim() || role.name;
}

/** URL of an uploaded role avatar image served by Projector. */
export function roleAvatarUrl(file: string): string {
  return `/api/agent/roles/avatars/${encodeURIComponent(file)}`;
}
