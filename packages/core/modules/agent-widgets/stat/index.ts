import { defineWidget } from "../../widget-catalog/index.ts";

export const statWidget = defineWidget({
  name: "Stat",
  group: "data",
  summary: "metric tile (label, value, optional % delta)",
  props: {
    label: { type: "string", description: "metric label", required: true },
    value: { type: "string | number", description: "metric value", required: true },
    delta: {
      type: "number",
      description: "percentage change without % (e.g. 3.6; sign sets color)",
    },
    hint: { type: "string", description: "small subtitle" },
  },
  example: '<Stat label="Revenue" value="$4.2M" :delta="12" hint="QoQ" />',
});
