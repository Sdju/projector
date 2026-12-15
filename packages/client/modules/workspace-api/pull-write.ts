import type {
  PullRequestApprovalResult,
  PullRequestDiscussion,
  PullRequestDiscussionNote,
} from "@ai-projector/core/modules/workspace/index.ts";
import type { WorkspaceProfile } from "./profile.ts";

const READONLY = "Изменение merge/pull request недоступно для этого источника";

export function createPullWriters(profileOf: (projectId: string) => WorkspaceProfile) {
  function write(projectId: string) {
    const provider = profileOf(projectId).providers.pulls;
    if (!provider?.write) throw new Error(READONLY);
    return provider.write.bind(provider);
  }
  return {
    createWorkspacePullComment: async (
      projectId: string,
      number: number,
      body: string,
      thread = false,
    ): Promise<PullRequestDiscussion> =>
      (await write(projectId)(
        "comment",
        { number, body, thread },
        "Не удалось отправить комментарий",
      )) as PullRequestDiscussion,
    replyWorkspacePullDiscussion: async (
      projectId: string,
      number: number,
      discussionId: string,
      body: string,
    ): Promise<PullRequestDiscussionNote> =>
      (await write(projectId)(
        "reply",
        { number, discussionId, body },
        "Не удалось отправить ответ",
      )) as PullRequestDiscussionNote,
    resolveWorkspacePullDiscussion: async (
      projectId: string,
      number: number,
      discussionId: string,
      resolved: boolean,
    ): Promise<PullRequestDiscussion> =>
      (await write(projectId)(
        "resolve",
        { number, discussionId, resolved },
        "Не удалось изменить статус обсуждения",
      )) as PullRequestDiscussion,
    approveWorkspacePull: async (
      projectId: string,
      number: number,
      sha?: string,
    ): Promise<PullRequestApprovalResult> =>
      (await write(projectId)(
        "approve",
        { number, ...(sha ? { sha } : {}) },
        "Не удалось одобрить merge request",
      )) as PullRequestApprovalResult,
    unapproveWorkspacePull: async (
      projectId: string,
      number: number,
    ): Promise<PullRequestApprovalResult> =>
      (await write(projectId)(
        "unapprove",
        { number },
        "Не удалось снять одобрение",
      )) as PullRequestApprovalResult,
  };
}
