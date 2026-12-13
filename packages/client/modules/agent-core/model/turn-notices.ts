import type { AgentNotice, AgentPart, AgentTurn } from "./types.ts";

/** The part for an agent notice, or `undefined` when the chat already shows the same one. */
export function noticePart(
  turns: readonly AgentTurn[],
  notice: AgentNotice,
): AgentPart | undefined {
  // An agent repeats a warning about its setup on every turn; once per chat is enough.
  const known = turns.some((turn) =>
    turn.parts?.some(
      (part) =>
        part.type === "notice" &&
        part.title === notice.title &&
        part.description === notice.description,
    ),
  );
  if (known) return undefined;
  return {
    type: "notice",
    severity: notice.severity,
    title: notice.title,
    ...(notice.description ? { description: notice.description } : {}),
    ...(notice.source ? { source: notice.source } : {}),
  };
}
