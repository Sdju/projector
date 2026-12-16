import { listIntegrations } from "../../../modules/integration-store/index.ts";
import { dockerIntegrationStatus } from "../../../modules/docker/index.ts";
import { startCloneJob, cloneJob, cancelCloneJob } from "../../../modules/git-import/index.ts";
import type { GitHostAdapter } from "../../../modules/git-host-contract/index.ts";
import { gitHostAdapters } from "../../../modules/git-hosts/index.ts";

import { isLocalRequest } from "../../../modules/access/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import {
  json,
  readBody,
  type RouteDefinition,
  type RouteHandler,
} from "../../../modules/transport/index.ts";

import { withRuntime } from "../../../modules/project-presentation/index.ts";

function endpoint(
  method: string | readonly string[],
  path: string,
  handler: RouteHandler,
): RouteDefinition {
  return {
    method,
    path,
    handler: (context) => {
      context.res.setHeader("Cache-Control", "no-store");
      return handler(context);
    },
  };
}

function hostRoutes(adapter: GitHostAdapter): RouteDefinition[] {
  const base = `/api/integrations/${adapter.id}`;
  return [
    endpoint("PUT", base, async ({ req, res }) => {
      json(res, 200, await adapter.configure(await readBody(req)));
    }),
    endpoint("POST", `${base}/auth`, async ({ req, res }) => {
      json(res, 200, await adapter.connect(await readBody(req)));
    }),
    endpoint("DELETE", `${base}/auth`, async ({ res }) => {
      json(res, 200, await adapter.disconnect());
    }),
    endpoint("POST", `${base}/token`, async ({ req, res }) => {
      // Secrets are shown only on this machine, never over LAN and never to the agent.
      if (!isLocalRequest(req))
        throw new HttpError(403, "Токен можно показать только на локальной машине");
      json(res, 200, await adapter.reveal());
    }),
    endpoint("GET", `${base}/repositories`, async ({ res, url }) => {
      json(res, 200, await adapter.repositories(Number(url.searchParams.get("page") ?? 1)));
    }),
    ...(adapter.beginLogin
      ? [
          endpoint("POST", `${base}/device`, async ({ res }) => {
            json(res, 200, await adapter.beginLogin?.());
          }),
        ]
      : []),
    ...(adapter.pollLogin
      ? [
          endpoint("POST", `${base}/device/poll`, async ({ req, res }) => {
            json(res, 200, await adapter.pollLogin?.(await readBody(req)));
          }),
        ]
      : []),
    endpoint("POST", `${base}/import`, async ({ req, res }) => {
      const result = await adapter.importProject(await readBody(req));
      json(res, 201, { project: withRuntime(result.project) });
    }),
    endpoint("POST", `${base}/clone`, async ({ req, res }) => {
      const result = await adapter.cloneProject(await readBody(req));
      json(res, 201, { project: withRuntime(result.project) });
    }),
    endpoint("POST", `${base}/clone-jobs`, async ({ req, res }) => {
      json(res, 202, {
        job: startCloneJob(await readBody(req), (body, hooks) => adapter.cloneProject(body, hooks)),
      });
    }),
    ...jobRoutes(adapter.id),
  ];
}

function jobRoutes(hostId: string): RouteDefinition[] {
  const path = `/api/integrations/${hostId}/clone-jobs/:id([0-9a-f-]{36})`;
  return [
    endpoint("GET", path, async ({ res, params }) => {
      const job = cloneJob(params.id);
      json(res, 200, { job: job.project ? { ...job, project: withRuntime(job.project) } : job });
    }),
    endpoint("DELETE", path, async ({ res, params }) => {
      json(res, 200, { job: cancelCloneJob(params.id) });
    }),
  ];
}

export const routes: RouteDefinition[] = [
  endpoint("GET", "/api/integrations", async ({ res }) => {
    json(
      res,
      200,
      await listIntegrations([
        ...gitHostAdapters().map((adapter) => () => adapter.status()),
        dockerIntegrationStatus,
      ]),
    );
  }),
  ...gitHostAdapters().flatMap((adapter) => [...hostRoutes(adapter), ...adapter.routes()]),
];
