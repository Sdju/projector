import { createReadStream } from "node:fs";
import type { MediaCapability } from "@ai-projector/core/modules/media/index.ts";
import { isMediaCapability, mediaJobView } from "@ai-projector/core/modules/media/index.ts";
import { isLocalRequest } from "../../modules/access/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import {
  cancelMediaJob,
  generateMedia,
  listMediaModels,
  mediaFile,
  mediaJob,
  mediaProviders,
  temporaryMediaKey,
} from "../../modules/media/index.ts";
import { defineRoute } from "../../modules/api-route/index.ts";
import { json, readBody } from "../../modules/transport/index.ts";

const MEDIA_BODY_LIMIT = 100 * 1024 * 1024;

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/media",
    handler: () => mediaProviders(),
  }),
  defineRoute({
    method: "GET",
    path: "/api/media/models",
    handler: ({ url }) => {
      const raw = url.searchParams.get("capability")?.trim() ?? "";
      if (raw && !isMediaCapability(raw)) throw new HttpError(400, "Неизвестная медиа-возможность");
      return listMediaModels(raw ? (raw as MediaCapability) : undefined).then((models) => ({
        models,
      }));
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/media/generate",
    body: true,
    bodyLimit: MEDIA_BODY_LIMIT,
    handler: async ({ res, body }) => {
      const job = await generateMedia(body);
      if (job.status !== "succeeded") res.setHeader("Location", `/api/media/jobs/${job.id}`);
      json(res, job.status === "succeeded" ? 200 : 202, mediaJobView(job));
    },
  }),
  defineRoute({
    method: "GET",
    path: "/api/media/jobs/:id",
    handler: async ({ params }) => mediaJobView(await mediaJob(params.id!)),
  }),
  defineRoute({
    method: "POST",
    path: "/api/media/jobs/:id/cancel",
    handler: async ({ params }) => mediaJobView(await cancelMediaJob(params.id!)),
  }),
  defineRoute({
    method: "GET",
    path: "/api/media/files/:id",
    handler: async ({ res, params }) => {
      const file = await mediaFile(params.id!);
      res.statusCode = 200;
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", file.meta.mime);
      res.setHeader("Content-Length", String(file.meta.size));
      res.setHeader("Content-Disposition", `inline; filename="${file.meta.id}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      const stream = createReadStream(file.path);
      stream.on("error", () => {
        if (!res.headersSent) json(res, 404, { error: "Медиа-файл не найден" });
        else res.destroy();
      });
      stream.pipe(res);
    },
  }),
  defineRoute({
    method: "POST",
    path: "/api/media/keys/temporary",
    handler: async ({ req }) => {
      if (!isLocalRequest(req))
        throw new HttpError(403, "Временный ключ выдаётся только с локальной машины");
      return temporaryMediaKey(await readBody(req, MEDIA_BODY_LIMIT));
    },
  }),
];
