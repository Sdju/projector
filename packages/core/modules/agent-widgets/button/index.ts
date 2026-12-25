import { defineWidget } from "../../widget-catalog/index.ts";

export const buttonWidget = defineWidget({
  name: "Button",
  group: "action",
  summary: "action button (sends data to agent only on user click)",
  props: {
    submit: { type: "boolean", description: "submit enclosing <Form> values" },
    reset: { type: "boolean", description: "reset enclosing <Form> to initial values" },
    preset: { type: "object", description: "set form fields by name: {field: value}" },
    send: { type: "string | object", description: "send payload directly to agent (outside form)" },
    summary: { type: "string", description: "prefix line before payload in sent message" },
    sentLabel: { type: "string", description: "label after sending" },
  },
  slot: "button label",
  notes: [
    "Sending locks the button and form. Without submit/send/preset/reset it is a normal button for @click.",
  ],
  guide:
    "Props: submit?, reset?, preset?: object, send?: string|object, summary?, sentLabel?. Without action props, use @click.",
  example: '<Button send="Yes, continue" summary="Reply">Continue</Button>',
});
