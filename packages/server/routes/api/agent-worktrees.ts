import {
  type MergePolicy,
  assertCopyAvailable,
  holdJobWorktree,
  worktreeInventory,
  manageCopy,
  mergeWorktree,
  removeWorktree,
  worktreeStatus,
} from "../../modules/agent/index.ts";
import { withMergeWorkflow } from "../../modules/workflows/index.ts";
import { createRouteBuilder } from "../../modules/api-route/index.ts";
import { asString, json } from "../../modules/transport/index.ts";

const route = createRouteBuilder({ denied: "Доступно только со страницы Projector" });

/** The isolated copies of a project that agent chats work in: what changed, merge, discard. */
export const routes = [
  route({
    method: "GET",
    path: "/api/agent/worktrees",
    project: "input",
    handler: ({ project }) => worktreeInventory(project.id, project.path),
  }),
  route({
    method: "POST",
    path: "/api/agent/worktrees",
    access: "write",
    project: "input",
    body: true,
    handler: async ({ project, body }) => {
      const id = asString(body.id);
      const release = holdJobWorktree(id);
      try {
        await manageCopy(
          project.id,
          project.path,
          id,
          asString(body.action),
          asString(body.head),
          asString(body.target),
          asString(body.path),
        );
        return { ok: true };
      } finally {
        release();
      }
    },
  }),
  route({
    method: "GET",
    path: "/api/agent/worktree",
    project: "input",
    handler: ({ project, url }) =>
      worktreeStatus(project.id, url.searchParams.get("id") ?? "", project.path),
  }),
  ...(["merge", "discard"] as const).map((action) =>
    route({
      method: "POST",
      path: "/api/agent/worktree/" + action,
      access: "write",
      project: "input",
      body: true,
      handler: async ({ res, project, body }) => {
        const id = asString(body.id);
        async function settle(policy?: MergePolicy) {
          const release = holdJobWorktree(id);
          try {
            await assertCopyAvailable(project.id, id, "chat");
            if (action === "merge")
              return await mergeWorktree(project.id, id, project.path, policy);
            await removeWorktree(project.id, id, project.path);
            return { ok: true };
          } finally {
            release();
          }
        }
        const result =
          action === "merge"
            ? await withMergeWorkflow(settle, body.interactive === true)
            : await settle();
        json(res, "runId" in result ? 202 : 200, result);
      },
    }),
  ),
];
