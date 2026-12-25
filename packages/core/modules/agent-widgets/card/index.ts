import { defineWidget } from "../../widget-catalog/index.ts";

export const cardWidget = defineWidget({
  name: "Card",
  group: "layout",
  summary: "bordered group container",
  props: {
    title: { type: "string", description: "heading" },
    hint: { type: "string", description: "subtitle under heading" },
    tone: { type: "'neutral' | 'warning'", description: "border accent" },
  },
  slot: "card body",
  example: '<Card title="Summary" hint="Q4">Revenue grew 12%.</Card>',
});
