import { defineWidget } from "../../widget-catalog/index.ts";

export const fieldWidget = defineWidget({
  name: "Field",
  group: "form",
  summary: "form/reactive input control",
  props: {
    type: {
      type: "string",
      description:
        "text, textarea, number, slider, select, radio, checks, switch, date, time, or segmented (default text)",
    },
    name: { type: "string", description: "field key in Form/IntelligentForm" },
    label: { type: "string", description: "field label" },
    hint: { type: "string", description: "helper text under field" },
    initial: {
      type: "string | number | boolean | array",
      description: "initial value (array for checks, boolean for switch)",
    },
    placeholder: { type: "string", description: "placeholder for text/textarea/number" },
    required: { type: "boolean", description: "required field" },
    disabled: { type: "boolean", description: "disable input" },
    options: {
      type: "array",
      description: "for select/radio/checks/segmented: strings or {value, label?, hint?}",
    },
    min: { type: "number", description: "min for number/slider" },
    max: { type: "number", description: "max for number/slider" },
    step: { type: "number", description: "step for number/slider" },
    unit: { type: "string", description: "unit suffix for number/slider" },
    rows: { type: "number", description: "row count for textarea" },
    rich: {
      type: "boolean",
      description:
        "rich composer input with @file mentions, files and images (default in Canvas action forms; opt-in for Canvas view blocks with v-model:parts)",
    },
    parts: {
      type: "array",
      description: "bound message parts (chips) for rich fields via v-model:parts in Canvas views",
    },
  },
  model: { type: "string | number | boolean | array", description: "bound value" },
  guide: [
    "type: text|textarea|number|slider|select|radio|checks|switch|date|time|segmented. Supports v-model.",
    "Common: name?, label?, hint?, initial?, placeholder?, required?, disabled?. Extra: options (select/radio/checks/segmented), min/max/step/unit (number/slider), rows (textarea).",
  ].join("\n"),
  example:
    '<Field type="select" name="mode" label="Mode" :options="[\'server\',\'window\']" />\n<Field type="slider" name="port" label="Port" :min="3000" :max="9000" :initial="4177" />',
});
