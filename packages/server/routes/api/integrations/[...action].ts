import { listIntegrations } from "../../../modules/integration-store/index.ts";
import { dockerIntegrationStatus } from "../../../modules/docker/index.ts";
import { startCloneJob, cloneJob, cancelCloneJob } from "../../../modules/git-import/index.ts";
import type { GitHostAdapter } from "../../../modules/git-host-contract/index.ts";
import { gitHostAdapters } from "../../../modules/git-hosts/index.ts";

import { isLocalRequest } from "../../../modules/access/index.ts";
import { HttpError } from "../../../modules/http/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";
import type { ApiRouteContext } from "../../../modules/api-route/index.ts";
import { readBody } from "../../../modules/transport/index.ts";

import { withRuntime } from "../../../modules/project-presentation/index.ts";

function endpoint(
  method: string | readonly string[],
  path: string,
  handler: (context: ApiRouteContext) => unknown,
  status?: number,
) {
  return defineRoute({ method, path, status, handler });
}

function hostRoutes(adapter: GitHostAdapter) {
  const base = `/api/integrations/${adapter.id}`;
  return [
    endpoint("PUT", base, async ({ req }) => adapter.configure(await readBody(req))),
    endpoint("POST", `${base}/auth`, async ({ req }) => adapter.connect(await readBody(req))),
    endpoint("DELETE", `${base}/auth`, () => adapter.disconnect()),
    endpoint("POST", `${base}/token`, ({ req }) => {
      // Secrets are shown only on this machine, never over LAN and never to the agent.
      if (!isLocalRequest(req))
        throw new HttpError(403, "Токен можно показать только на локальной машине");
      return adapter.reveal();
    }),
    endpoint("GET", `${base}/repositories`, ({ url }) =>
      adapter.repositories(Number(url.searchParams.get("page") ?? 1)),
    ),
    ...(adapter.beginLogin
      ? [endpoint("POST", `${base}/device`, () => adapter.beginLogin?.())]
      : []),
    ...(adapter.pollLogin
      ? [
          endpoint("POST", `${base}/device/poll`, async ({ req }) =>
            adapter.pollLogin?.(await readBody(req)),
          ),
        ]
      : []),
    endpoint(
      "POST",
      `${base}/import`,
      async ({ req }) => {
        const result = await adapter.importProject(await readBody(req));
        return { project: withRuntime(result.project) };
      },
      201,
    ),
    endpoint(
      "POST",
      `${base}/clone`,
      async ({ req }) => {
        const result = await adapter.cloneProject(await readBody(req));
        return { project: withRuntime(result.project) };
      },
      201,
    ),
    endpoint(
      "POST",
      `${base}/clone-jobs`,
      async ({ req }) => ({
        job: startCloneJob(await readBody(req), (body, hooks) => adapter.cloneProject(body, hooks)),
      }),
      202,
    ),
    ...jobRoutes(adapter.id),
  ];
}

function jobRoutes(hostId: string) {
  const path = `/api/integrations/${hostId}/clone-jobs/:id([0-9a-f-]{36})`;
  return [
    endpoint("GET", path, ({ params }) => {
      const job = cloneJob(params.id);
      return { job: job.project ? { ...job, project: withRuntime(job.project) } : job };
    }),
    endpoint("DELETE", path, ({ params }) => ({ job: cancelCloneJob(params.id) })),
  ];
}

export const routes = [
  endpoint("GET", "/api/integrations", () =>
    listIntegrations([
      ...gitHostAdapters().map((adapter) => () => adapter.status()),
      dockerIntegrationStatus,
    ]),
  ),
  ...gitHostAdapters().flatMap((adapter) => [...hostRoutes(adapter), ...adapter.routes()]),
];
