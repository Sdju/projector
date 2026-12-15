import {
  assertCopyAvailable,
  holdJobWorktree,
  worktreeInventory,
  manageCopy,
  mergeWorktree,
  removeWorktree,
  worktreeStatus,
} from "../../modules/agent/index.ts";
import { accessAllowed } from "../../modules/access/index.ts";
import { HttpError } from "../../modules/http/index.ts";
import { loadProjects } from "../../modules/projects/index.ts";
import { asString, json, readBody } from "../../modules/transport/index.ts";
import type { RouteDefinition } from "../../modules/transport/index.ts";

async function projectPath(projectId: string): Promise<string> {
  const project = (await loadProjects()).find((item) => item.id === projectId);
  if (!project) throw new Error("Проект не найден");
  return project.path;
}

/** The isolated copies of a project that agent chats work in: what changed, merge, discard. */
export const routes: RouteDefinition[] = [
  {
    method: "GET",
    path: "/api/agent/worktrees",
    handler: async ({ res, url }) => {
      const project = url.searchParams.get("projectId") ?? "";
      json(res, 200, await worktreeInventory(project, await projectPath(project)));
    },
  },
  {
    method: "POST",
    path: "/api/agent/worktrees",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Доступно только со страницы Projector");
      const body = await readBody(req);
      const project = asString(body.projectId);
      const id = asString(body.id);
      const release = holdJobWorktree(id);
      try {
        await manageCopy(
          project,
          await projectPath(project),
          id,
          asString(body.action),
          asString(body.head),
          asString(body.target),
          asString(body.path),
        );
        json(res, 200, { ok: true });
      } finally {
        release();
      }
    },
  },
  {
    method: "GET",
    path: "/api/agent/worktree",
    handler: async ({ res, url }) => {
      const projectId = url.searchParams.get("projectId") ?? "";
      json(
        res,
        200,
        await worktreeStatus(
          projectId,
          url.searchParams.get("id") ?? "",
          await projectPath(projectId),
        ),
      );
    },
  },
  {
    method: "POST",
    path: "/api/agent/worktree/merge",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Доступно только со страницы Projector");
      const body = await readBody(req);
      const projectId = asString(body.projectId);
      const id = asString(body.id);
      const root = await projectPath(projectId);
      const release = holdJobWorktree(id);
      try {
        await assertCopyAvailable(projectId, id, "chat");
        json(res, 200, await mergeWorktree(projectId, id, root));
      } finally {
        release();
      }
    },
  },
  {
    method: "POST",
    path: "/api/agent/worktree/discard",
    handler: async ({ req, res }) => {
      if (!accessAllowed(req, true))
        throw new HttpError(403, "Доступно только со страницы Projector");
      const body = await readBody(req);
      const projectId = asString(body.projectId);
      const id = asString(body.id);
      const root = await projectPath(projectId);
      const release = holdJobWorktree(id);
      try {
        await assertCopyAvailable(projectId, id, "chat");
        await removeWorktree(projectId, id, root);
      } finally {
        release();
      }
      json(res, 200, { ok: true });
    },
  },
];
