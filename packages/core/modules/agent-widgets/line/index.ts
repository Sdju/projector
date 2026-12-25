import { defineWidget } from "../../widget-catalog/index.ts";

export const lineWidget = defineWidget({
  name: "Line",
  group: "data",
  summary: "line chart",
  props: {
    labels: { type: "string[]", description: "X-axis labels", required: true },
    series: {
      type: "[{name,data:number[]}]",
      description: "data series matching labels",
      required: true,
    },
    height: { type: "number", description: "height in px (default 160)" },
  },
  example: "<Line :labels=\"['Jan','Feb']\" :series=\"[{name:'Revenue',data:[10,14]}]\" />",
});
