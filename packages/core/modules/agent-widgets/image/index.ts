import { defineWidget } from "../../widget-catalog/index.ts";

export const imageWidget = defineWidget({
  name: "Image",
  group: "data",
  summary: "image with caption and zoom",
  props: {
    src: {
      type: "string",
      description: "URL, data: URI, project-relative path, or absolute disk path",
      required: true,
    },
    live: { type: "boolean", description: "read current file instead of response snapshot" },
    alt: { type: "string", description: "accessible description", required: true },
    caption: { type: "string", description: "caption below image" },
    fit: { type: '"contain" | "cover"', description: "object-fit (default contain)" },
    height: { type: "number", description: "height in px (default 240)" },
  },
  notes: [
    "Resolves project and disk paths like markdown images; snapshots local files unless `live` is set.",
  ],
  guide:
    'Props: src: string (URL/data:/project or disk path), alt: string, caption?, fit?: "contain"|"cover", height?: number, live?.',
  example: '<Image src="docs/chart.png" alt="Sales chart" caption="Q4 sales" :height="240" />',
});
