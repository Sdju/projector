import { defineWidget } from "../../widget-catalog/index.ts";

export const formWidget = defineWidget({
  name: "Form",
  group: "form",
  summary: "scriptless form collecting named Fields (prefer IntelligentForm for answer forms)",
  answer: true,
  slot: "named Field controls and Buttons",
  notes: [
    "Place named Field controls inside; Button with submit sends JSON and locks the form, reset restores initials, preset sets field values.",
    "As the final block, it replaces the chat input; do not write text after it.",
  ],
  guide:
    "Contains named Fields + Button submit/reset/preset. As final block, becomes composer input (no text after).",
  example:
    '<Form><Field type="checks" name="scripts" :options="[\'start\',\'test\']" /><Button submit summary="Selection">Apply</Button></Form>',
});
