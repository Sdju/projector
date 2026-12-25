import { defineWidget } from "../../widget-catalog/index.ts";

export const chipsWidget = defineWidget({
  name: "Chips",
  group: "data",
  summary: "colored tags/badges",
  props: {
    items: {
      type: "(string | {label, tone?, icon?})[]",
      description:
        "tone: neutral|info|success|warning|danger|accent (cycles if omitted); icon: InlineIcon name",
      required: true,
    },
    mono: { type: "boolean", description: "monospace font for code, hashes, versions" },
  },
  guide:
    "Props: items: (string|{label,tone?,icon?})[], mono?. tone: neutral|info|success|warning|danger|accent.",
  example: `<Chips :items="['TS',{label:'done',tone:'success',icon:'circle-check'},{label:'risk',tone:'warning',icon:'alert'}]" />`,
});
