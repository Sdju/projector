import { pipeline } from "node:stream/promises";
import { defineRoute } from "../../../../modules/api-route/index.ts";
import { openProjectSiteFile } from "../../../../modules/workspace/index.ts";

const sitePath = "/api/projects/:id/site/**";

/**
 * Файлы проекта по обычным путям, чтобы относительные ссылки HTML-документа работали
 * без переписывания. Документ исполняется в песочнице без origin Projector: его скрипты
 * не получают доступ к API (терминалы, запись файлов).
 */
export const routes = [
  defineRoute({
    method: ["GET", "HEAD"],
    path: sitePath,
    access: "read",
    denied: "Просмотр доступен только со страницы Projector",
    project: "param",
    handler: async ({ res, url, method, path, params, project }) => {
      const file = await openProjectSiteFile(project.path, params["0"] ?? "");
      if ("redirect" in file) {
        res.writeHead(307, { Location: `${path}/${url.search}` }).end();
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      // Cross-origin for the opaque sandbox origin: fonts, modules and fetch() need CORS.
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader(
        "Content-Security-Policy",
        "sandbox allow-scripts allow-forms allow-popups allow-modals",
      );
      res.setHeader("Content-Type", file.type);
      res.setHeader("Content-Length", file.size);
      if (method === "HEAD") {
        file.stream.destroy();
        res.end();
        return;
      }
      await pipeline(file.stream, res).catch(() => res.destroy());
    },
  }),
];
