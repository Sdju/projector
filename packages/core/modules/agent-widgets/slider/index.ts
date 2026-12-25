import { defineWidget } from "../../widget-catalog/index.ts";

export const sliderWidget = defineWidget({
  name: "Slider",
  group: "form",
  summary: "legacy range slider",
  hidden: true,
  props: {
    label: { type: "string", description: "field label" },
    min: { type: "number", description: "minimum (default 0)" },
    max: { type: "number", description: "maximum (default 100)" },
    step: { type: "number", description: "step increment" },
    unit: { type: "string", description: "unit suffix" },
    name: { type: "string", description: "field name inside <Form>" },
    initial: { type: "number", description: "initial value (default min)" },
  },
  model: { type: "number", description: "current value" },
  example: '<Slider name="port" label="Port" :min="3000" :max="9000" unit="" :initial="4000" />',
});
