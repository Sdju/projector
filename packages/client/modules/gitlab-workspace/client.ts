import type {
  GitlabEntry,
  GitlabFile,
  GitlabRepository,
} from "@ai-projector/core/modules/gitlab/index.ts";
import type {
  IssueDetail,
  IssueList,
  PipelineDetail,
  PipelineJobDetail,
  PipelineList,
  PullRequestApprovalResult,
  PullRequestChanges,
  PullRequestComparison,
  PullRequestDetail,
  PullRequestDiscussion,
  PullRequestDiscussionNote,
  PullRequestList,
  ReleaseDetail,
  ReleaseList,
} from "@ai-projector/core/modules/workspace/index.ts";
import {
  createBrowseReader,
  createBrowseWriter,
  WorkspaceRequestError,
} from "../workspace-api/index.ts";

/** GitLab сообщает об ошибке тем же типом, что и остальные интеграции. */
export { WorkspaceRequestError as GitlabRequestError };

/**
 * Reads one GitLab browse action. `repository` is the canonical `<instance>/<path>` form the
 * server allowlists against the configured instance.
 */
export const readGitlab = createBrowseReader(
  "/api/integrations/gitlab/browse",
  "Не удалось прочитать GitLab",
);

export const writeGitlab = createBrowseWriter(
  "/api/integrations/gitlab/browse",
  "Не удалось выполнить действие в GitLab",
);

export const readRepository = (repository: string, ref = "", signal?: AbortSignal) =>
  readGitlab<GitlabRepository>("repository", { repository, ref }, signal);
export const readTree = (
  repository: string,
  sha: string,
  path = "",
  signal?: AbortSignal,
  recursive = false,
) =>
  readGitlab<{ entries: GitlabEntry[]; truncated: boolean }>(
    "tree",
    { repository, sha, path, ...(recursive ? { recursive: "true" } : {}) },
    signal,
  );
export const readFile = (repository: string, sha: string, path: string, signal?: AbortSignal) =>
  readGitlab<GitlabFile>("file", { repository, sha, path }, signal);
export const searchSnapshots = (
  repository: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) =>
  readGitlab<{
    hits: import("@ai-projector/core/modules/workspace/index.ts").SearchHit[];
    truncated: boolean;
  }>("search", { repository, ...params }, signal);
/** History actions (`log`, `commit`, `commit-diff`); the server decides which parameters it needs. */
export function readGit<T = unknown>(
  action: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) {
  return readGitlab<T>(action, params, signal);
}
export const readIssues = (
  repository: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) => readGitlab<IssueList>("issues", { repository, ...params }, signal);
export const readIssue = (repository: string, number: number, signal?: AbortSignal) =>
  readGitlab<IssueDetail>("issue", { repository, number: String(number) }, signal);
export const readMergeRequests = (
  repository: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) => readGitlab<PullRequestList>("merge-requests", { repository, ...params }, signal);
export const readMergeRequest = (repository: string, number: number, signal?: AbortSignal) =>
  readGitlab<PullRequestDetail>("merge-request", { repository, number: String(number) }, signal);
export const readMergeRequestFiles = (repository: string, number: number, signal?: AbortSignal) =>
  readGitlab<PullRequestChanges>(
    "merge-request-files",
    { repository, number: String(number) },
    signal,
  );
export const readMergeRequestDiff = (
  repository: string,
  number: number,
  path: string,
  signal?: AbortSignal,
  head?: string,
  base?: string,
) =>
  readGitlab<PullRequestComparison>(
    "merge-request-diff",
    {
      repository,
      number: String(number),
      path,
      ...(head ? { head } : {}),
      ...(base ? { base } : {}),
    },
    signal,
  );
export const readPipelines = (
  repository: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) => readGitlab<PipelineList>("pipelines", { repository, ...params }, signal);
export const readPipeline = (repository: string, id: number, signal?: AbortSignal) =>
  readGitlab<PipelineDetail>("pipeline", { repository, id: String(id) }, signal);
export const readJob = (repository: string, id: number, signal?: AbortSignal) =>
  readGitlab<PipelineJobDetail>("job", { repository, id: String(id) }, signal);
export const readReleases = (
  repository: string,
  params: Record<string, string>,
  signal?: AbortSignal,
) => readGitlab<ReleaseList>("releases", { repository, ...params }, signal);
export const readRelease = (repository: string, tag: string, signal?: AbortSignal) =>
  readGitlab<ReleaseDetail>("release", { repository, tag }, signal);

export const createMergeRequestComment = (
  repository: string,
  number: number,
  body: string,
  thread = false,
  failure?: string,
) =>
  writeGitlab<PullRequestDiscussion>(
    "merge-request-comment",
    "POST",
    {
      repository,
      number,
      body,
      thread,
    },
    undefined,
    failure,
  );

export const replyMergeRequestDiscussion = (
  repository: string,
  number: number,
  discussionId: string,
  body: string,
  failure?: string,
) =>
  writeGitlab<PullRequestDiscussionNote>(
    "merge-request-reply",
    "POST",
    {
      repository,
      number,
      discussionId,
      body,
    },
    undefined,
    failure,
  );

export const resolveMergeRequestDiscussion = (
  repository: string,
  number: number,
  discussionId: string,
  resolved: boolean,
  failure?: string,
) =>
  writeGitlab<PullRequestDiscussion>(
    "merge-request-resolve",
    "PUT",
    {
      repository,
      number,
      discussionId,
      resolved,
    },
    undefined,
    failure,
  );

export const approveMergeRequest = (
  repository: string,
  number: number,
  sha?: string,
  failure?: string,
) =>
  writeGitlab<PullRequestApprovalResult>(
    "merge-request-approve",
    "POST",
    {
      repository,
      number,
      ...(sha ? { sha } : {}),
    },
    undefined,
    failure,
  );

export const unapproveMergeRequest = (repository: string, number: number, failure?: string) =>
  writeGitlab<PullRequestApprovalResult>(
    "merge-request-unapprove",
    "POST",
    {
      repository,
      number,
    },
    undefined,
    failure,
  );
