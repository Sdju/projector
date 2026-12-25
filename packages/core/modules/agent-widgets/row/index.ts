import { defineWidget } from "../../widget-catalog/index.ts";

export const rowWidget = defineWidget({
  name: "Row",
  group: "layout",
  summary: "wrapping flex row (ideal for Stat items)",
  props: {
    gap: { type: "number", description: "gap in px" },
  },
  slot: "row items",
  example: '<Row><Stat label="A" value="1" /><Stat label="B" value="2" /></Row>',
});
