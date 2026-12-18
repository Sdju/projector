import type { MessagePart } from "../model/types.ts";

export { chipText, messageText } from "@ai-projector/core/modules/agent-message/index.ts";

/** Merges neighbouring text and drops empty text, so equal messages have equal parts. */
export function normalizeParts(parts: readonly MessagePart[]): MessagePart[] {
  const result: MessagePart[] = [];
  for (const part of parts) {
    if (part.type !== "text") result.push(part);
    else if (part.text) {
      const last = result.at(-1);
      if (last?.type === "text")
        result[result.length - 1] = { type: "text", text: last.text + part.text };
      else result.push(part);
    }
  }
  return result;
}

export const hasChips = (parts: readonly MessagePart[] | undefined): boolean =>
  !!parts?.some((part) => part.type !== "text");
