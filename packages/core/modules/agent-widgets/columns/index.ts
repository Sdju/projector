import { defineWidget } from "../../widget-catalog/index.ts";

export const columnsWidget = defineWidget({
  name: "Columns",
  group: "layout",
  summary: "responsive multi-column grid",
  props: {
    cols: { type: "number", description: "column count (default 2)" },
    gap: { type: "number", description: "gap in px" },
  },
  slot: "grid items",
  example:
    '<Columns :cols="2"><Stat label="A" value="10" /><Stat label="B" value="20" /></Columns>',
});
