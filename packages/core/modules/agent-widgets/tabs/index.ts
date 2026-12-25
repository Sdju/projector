import { defineWidget } from "../../widget-catalog/index.ts";

export const tabsWidget = defineWidget({
  name: "Tabs",
  group: "layout",
  summary: "tabbed container with <Tab> children",
  props: {
    options: {
      type: "array",
      description: "legacy switcher options when no Tab children are present",
    },
    name: { type: "string", description: "legacy switcher field name" },
    initial: { type: "string", description: "legacy switcher initial value" },
  },
  model: { type: "string", description: "active tab or value" },
  slot: "Tab children with title prop",
  notes: [
    "Hidden tabs preserve input state. For selecting a value, use Field type=segmented or radio.",
  ],
  guide:
    "Child <Tab title> preserves state when hidden. For value selection use Field type=segmented/radio.",
  example: '<Tabs><Tab title="Data">Monthly values</Tab><Tab title="Total">100</Tab></Tabs>',
});
