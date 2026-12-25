import { defineWidget } from "../../widget-catalog/index.ts";

export const barsWidget = defineWidget({
  name: "Bars",
  group: "data",
  summary: "horizontal bar chart",
  props: {
    items: { type: "[{label,value}]", description: "bar items", required: true },
    unit: { type: "string", description: "unit suffix after values" },
  },
  example: "<Bars unit=\" ms\" :items=\"[{label:'A',value:120},{label:'B',value:80}]\" />",
});
