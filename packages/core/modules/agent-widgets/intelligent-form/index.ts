import { defineWidget } from "../../widget-catalog/index.ts";

export const intelligentFormWidget = defineWidget({
  name: "IntelligentForm",
  group: "form",
  summary: "answer form rendered in composer and submitted by the shared send button",
  answer: true,
  props: {
    submit: {
      type: "string",
      description: "button label in message/snapshot (default Submit)",
    },
    summary: {
      type: "string",
      description: "prefix line before JSON payload sent to agent",
    },
    sentLabel: {
      type: "string",
      description: "button label after sending",
    },
  },
  slot: "named Field controls",
  notes: [
    "Use as the final block when collecting 2+ parameters/settings; write no text after it. Do not wrap in Card/Form and do not add Button submit.",
    "While active in the composer, the block is hidden in the reply; do not duplicate its fields in prose.",
  ],
  guide:
    "Props: summary?, submit?, sentLabel?. Put named Fields inside; do not wrap in Card/Form, add Button submit, or write text after it.",
  example:
    '<IntelligentForm summary="Project settings" submit="Apply"><Field type="radio" name="mode" :options="[\'server\',\'window\']" /><Field type="number" name="port" label="Port" :initial="4177" /></IntelligentForm>',
});
