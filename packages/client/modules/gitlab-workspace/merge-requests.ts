import {
  numberedReadProvider,
  WORKSPACE_ACTION_UNAVAILABLE,
  type PullsProvider,
  type PullWrite,
  type WorkspaceParams,
  type WorkspaceReadAction,
} from "../workspace-api/index.ts";
import {
  approveMergeRequest,
  createMergeRequestComment,
  readMergeRequest,
  readMergeRequestDiff,
  readMergeRequestFiles,
  readMergeRequests,
  replyMergeRequestDiscussion,
  resolveMergeRequestDiscussion,
  unapproveMergeRequest,
} from "./client.ts";

export interface GitlabMergeRequestApi {
  readMergeRequests?: typeof readMergeRequests;
  readMergeRequest?: typeof readMergeRequest;
  readMergeRequestFiles?: typeof readMergeRequestFiles;
  readMergeRequestDiff?: typeof readMergeRequestDiff;
  createMergeRequestComment?: typeof createMergeRequestComment;
  replyMergeRequestDiscussion?: typeof replyMergeRequestDiscussion;
  resolveMergeRequestDiscussion?: typeof resolveMergeRequestDiscussion;
  approveMergeRequest?: typeof approveMergeRequest;
  unapproveMergeRequest?: typeof unapproveMergeRequest;
}

/** Merge requests add changed-file reads and discussion/approval writes to the numbered contract. */
export function mergeRequestProvider(
  repository: string,
  api: GitlabMergeRequestApi = {},
): PullsProvider {
  const base = numberedReadProvider(
    "pulls",
    "pull",
    "merge request",
    repository,
    api.readMergeRequests ?? readMergeRequests,
    api.readMergeRequest ?? readMergeRequest,
  );
  return {
    read(action: WorkspaceReadAction, params: WorkspaceParams, signal?: AbortSignal) {
      if (action !== "pull-files" && action !== "pull-diff")
        return base.read(action, params, signal);
      const number = Number(params.number);
      if (!Number.isInteger(number) || number <= 0) throw new Error("Укажите номер merge request");
      if (action === "pull-files")
        return (api.readMergeRequestFiles ?? readMergeRequestFiles)(repository, number, signal);
      const path = params.path || "";
      if (!path) throw new Error("Укажите путь файла merge request");
      return (api.readMergeRequestDiff ?? readMergeRequestDiff)(
        repository,
        number,
        path,
        signal,
        params.head,
        params.base,
      );
    },
    write(endpoint: PullWrite, body: unknown, failure?: string) {
      const payload = (body ?? {}) as Record<string, unknown>;
      const str = (value: unknown) => (typeof value === "string" ? value : "");
      const number = Number(payload.number);
      if (!Number.isInteger(number) || number <= 0) throw new Error("Укажите номер merge request");
      if (endpoint === "comment")
        return (api.createMergeRequestComment ?? createMergeRequestComment)(
          repository,
          number,
          str(payload.body),
          payload.thread === true,
          failure,
        );
      if (endpoint === "reply")
        return (api.replyMergeRequestDiscussion ?? replyMergeRequestDiscussion)(
          repository,
          number,
          str(payload.discussionId),
          str(payload.body),
          failure,
        );
      if (endpoint === "resolve")
        return (api.resolveMergeRequestDiscussion ?? resolveMergeRequestDiscussion)(
          repository,
          number,
          str(payload.discussionId),
          payload.resolved === true,
          failure,
        );
      if (endpoint === "approve")
        return (api.approveMergeRequest ?? approveMergeRequest)(
          repository,
          number,
          typeof payload.sha === "string" ? payload.sha : undefined,
          failure,
        );
      if (endpoint === "unapprove")
        return (api.unapproveMergeRequest ?? unapproveMergeRequest)(repository, number, failure);
      throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
    },
  };
}
