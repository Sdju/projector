import { defineWidget } from "../../widget-catalog/index.ts";

export const checksWidget = defineWidget({
  name: "Checks",
  group: "form",
  summary: "legacy multi/single option picker",
  hidden: true,
  props: {
    options: {
      type: "array",
      description: "strings or {value, label?, hint?}",
      required: true,
    },
    single: { type: "boolean", description: "single choice instead of multiple" },
    name: { type: "string", description: "field name inside <Form>" },
    initial: { type: "array", description: "initial selected values" },
  },
  model: { type: "array", description: "selected values" },
  example:
    "<Checks name=\"scripts\" :initial=\"['test']\" :options=\"[{value:'start',hint:'dev server'},'test']\" />",
});
