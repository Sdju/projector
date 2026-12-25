import { defineWidget } from "../../widget-catalog/index.ts";

export const mediaWidget = defineWidget({
  name: "Media",
  group: "data",
  summary: "API media viewer (polls jobId or renders fileId: image, audio, video, text)",
  special: true,
  props: {
    jobId: {
      type: "string",
      description: "job id from ide.media.generate; polls /api/media/jobs/:id",
    },
    fileId: {
      type: "string",
      description: "downloaded file id (persists across server restarts)",
    },
    kind: {
      type: '"image" | "audio" | "video" | "text"',
      description: "media kind for fileId (default image)",
    },
    alt: { type: "string", description: "accessible description" },
    caption: { type: "string", description: "caption below media" },
    height: {
      type: "number",
      description: "image/video height in px (default 240)",
    },
  },
  notes: [
    "Pass `jobId` or `fileId` (`jobId` wins if both are set). Polls every 1.5s while queued/running.",
    "After server restart, use `fileId` with `kind`. Ready-to-use markup is returned in `ide.media.generate` result's `widget` field.",
  ],
  example: '<Media jobId="e3e7…" caption="Cat by window" />',
});
