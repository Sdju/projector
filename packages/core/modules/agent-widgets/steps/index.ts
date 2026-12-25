import { defineWidget } from "../../widget-catalog/index.ts";

export const stepsWidget = defineWidget({
  name: "Steps",
  group: "data",
  summary: "progress steps list",
  props: {
    items: {
      type: "[{title,text?,done?}]",
      description: "step entries",
      required: true,
    },
  },
  example: "<Steps :items=\"[{title:'Build',done:true},{title:'Test'}]\" />",
});
