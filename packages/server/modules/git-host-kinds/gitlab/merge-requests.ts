import {
  approveGitlabMergeRequest,
  createGitlabMergeRequestComment,
  replyGitlabMergeRequestDiscussion,
  resolveGitlabMergeRequestDiscussion,
  unapproveGitlabMergeRequest,
} from "../../gitlab/index.ts";
import { json, readBody, type RouteDefinition, type RouteHandler } from "../../transport/index.ts";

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

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** GitLab merge request write endpoints: comments, threaded replies, resolve/unresolve, approve/unapprove. */
export function gitlabMergeRequestRoutes(): RouteDefinition[] {
  return [
    endpoint(
      "POST",
      "/api/integrations/gitlab/browse/merge-request-comment",
      async ({ req, res }) => {
        const body = await readBody(req);
        json(
          res,
          201,
          await createGitlabMergeRequestComment(
            str(body.repository),
            Number(body.number),
            str(body.body),
            body.thread === true,
          ),
        );
      },
    ),
    endpoint(
      "POST",
      "/api/integrations/gitlab/browse/merge-request-reply",
      async ({ req, res }) => {
        const body = await readBody(req);
        json(
          res,
          201,
          await replyGitlabMergeRequestDiscussion(
            str(body.repository),
            Number(body.number),
            str(body.discussionId),
            str(body.body),
          ),
        );
      },
    ),
    endpoint(
      "PUT",
      "/api/integrations/gitlab/browse/merge-request-resolve",
      async ({ req, res }) => {
        const body = await readBody(req);
        json(
          res,
          200,
          await resolveGitlabMergeRequestDiscussion(
            str(body.repository),
            Number(body.number),
            str(body.discussionId),
            body.resolved as boolean,
          ),
        );
      },
    ),
    endpoint(
      "POST",
      "/api/integrations/gitlab/browse/merge-request-approve",
      async ({ req, res }) => {
        const body = await readBody(req);
        json(
          res,
          200,
          await approveGitlabMergeRequest(str(body.repository), Number(body.number), str(body.sha)),
        );
      },
    ),
    endpoint(
      "POST",
      "/api/integrations/gitlab/browse/merge-request-unapprove",
      async ({ req, res }) => {
        const body = await readBody(req);
        json(
          res,
          200,
          await unapproveGitlabMergeRequest(str(body.repository), Number(body.number)),
        );
      },
    ),
  ];
}
