import { defineWidget } from "../../widget-catalog/index.ts";

export const inputWidget = defineWidget({
  name: "Input",
  group: "form",
  summary: "legacy single/multi-line text input",
  hidden: true,
  props: {
    label: { type: "string", description: "field label" },
    placeholder: { type: "string", description: "placeholder text" },
    multiline: { type: "boolean", description: "multi-line textarea" },
    name: { type: "string", description: "field name inside <Form>" },
    initial: { type: "string", description: "initial text" },
  },
  model: { type: "string", description: "entered text" },
  example: '<Input name="note" label="Comment" multiline />',
});
