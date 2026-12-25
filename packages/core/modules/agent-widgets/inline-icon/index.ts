import { defineWidget } from "../../widget-catalog/index.ts";

/**
 * Lucide names kept deliberately small: every name is bundled into the chat, and an unknown icon
 * must not cost an arbitrary network request at render time.
 */
export const INLINE_ICON_NAMES = [
  "alert",
  "arrow-right",
  "check",
  "chevron-right",
  "circle-check",
  "clock",
  "cloud",
  "code",
  "database",
  "external-link",
  "file",
  "folder",
  "git-branch",
  "git-commit",
  "info",
  "lock",
  "package",
  "play",
  "search",
  "settings",
  "sparkles",
  "terminal",
  "test-tube",
  "x",
] as const;

export const inlineIconWidget = defineWidget({
  name: "InlineIcon",
  group: "data",
  summary: "small inline icon",
  props: {
    name: {
      type: "string",
      description: `one of: ${INLINE_ICON_NAMES.join(", ")}`,
      required: true,
    },
    label: { type: "string", description: "accessible label (decorative if omitted)" },
  },
  guide: `Props: name (${INLINE_ICON_NAMES.join("|")}), label?.`,
  example: '<InlineIcon name="git-branch" label="Branch" />',
});
