import { defineWidget } from "../../widget-catalog/index.ts";

export const donutWidget = defineWidget({
  name: "Donut",
  group: "data",
  summary: "donut chart with legend",
  props: {
    items: { type: "[{label,value}]", description: "slices", required: true },
    center: { type: "string", description: "center label" },
  },
  example: "<Donut center=\"100%\" :items=\"[{label:'A',value:60},{label:'B',value:40}]\" />",
});
