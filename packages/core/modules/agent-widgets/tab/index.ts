import { defineWidget } from "../../widget-catalog/index.ts";

export const tabWidget = defineWidget({
  name: "Tab",
  group: "layout",
  summary: "single tab inside <Tabs>",
  props: {
    title: { type: "string", description: "tab label", required: true },
    hint: { type: "string", description: "hover tooltip" },
  },
  slot: "tab content",
  example: '<Tab title="Data">Monthly values</Tab>',
});
