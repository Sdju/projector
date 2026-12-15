import { computed, ref, watch, type ShallowRef } from "vue";
import type {
  PullRequestDetail,
  PullRequestDiscussion,
} from "@ai-projector/core/modules/workspace/index.ts";
import {
  approveWorkspacePull,
  createWorkspacePullComment,
  replyWorkspacePullDiscussion,
  resolveWorkspacePullDiscussion,
  unapproveWorkspacePull,
  workspaceCapabilities,
} from "../../../../workspace-api/index.ts";

function syncBlockingResolved(
  discussions: PullRequestDiscussion[] | undefined,
  truncated: boolean | undefined,
  previous: boolean | undefined,
) {
  if (!discussions) return previous;
  const resolvable = discussions.filter((item) => item.resolvable);
  if (resolvable.some((item) => !item.resolved)) return false;
  if (truncated) return previous;
  return true;
}

/** Состояние и обработчики мутаций merge request: комментарии, ответы, resolve и approve. */
export function usePullActions(
  projectId: () => string,
  number: () => number,
  detail: ShallowRef<PullRequestDetail | undefined>,
  update: (fn: (current: PullRequestDetail) => PullRequestDetail) => void,
) {
  const supportsWrite = computed(() => workspaceCapabilities(projectId()).pullsWrite);
  const canWrite = computed(() => supportsWrite.value && detail.value?.canWrite !== false);
  const approvals = computed(() => detail.value?.approvals);
  const userHasApproved = computed(() => approvals.value?.userHasApproved === true);
  const canApprove = computed(
    () =>
      canWrite.value &&
      detail.value?.pull.state === "open" &&
      !userHasApproved.value &&
      approvals.value?.userCanApprove !== false,
  );
  const canUnapprove = computed(
    () => canWrite.value && detail.value?.pull.state === "open" && userHasApproved.value,
  );

  const actionError = ref("");
  const approving = ref(false);
  const submittingComment = ref(false);
  const replyingId = ref("");
  const resolvingId = ref("");

  function clearError() {
    actionError.value = "";
  }

  watch([projectId, number], () => {
    actionError.value = "";
    approving.value = false;
    submittingComment.value = false;
    replyingId.value = "";
    resolvingId.value = "";
  });

  async function runApprove(approve: boolean) {
    if (approving.value) return;
    const targetProject = projectId();
    const targetNumber = number();
    const headSha = detail.value?.diffRefs?.headSha || undefined;
    const isCurrent = () => projectId() === targetProject && number() === targetNumber;
    actionError.value = "";
    approving.value = true;
    try {
      const result = approve
        ? await approveWorkspacePull(targetProject, targetNumber, headSha)
        : await unapproveWorkspacePull(targetProject, targetNumber);
      if (!isCurrent()) return;
      update((current) => ({
        ...current,
        approvals: result.approvals,
        reviews: result.reviews,
      }));
    } catch (err) {
      if (isCurrent()) {
        actionError.value =
          err instanceof Error
            ? err.message
            : approve
              ? "Не удалось одобрить merge request"
              : "Не удалось снять одобрение";
      }
      throw err;
    } finally {
      if (isCurrent()) approving.value = false;
    }
  }

  async function runCreateComment(body: string, thread = false) {
    if (submittingComment.value) return;
    const targetProject = projectId();
    const targetNumber = number();
    const isCurrent = () => projectId() === targetProject && number() === targetNumber;
    actionError.value = "";
    submittingComment.value = true;
    try {
      const created = await createWorkspacePullComment(targetProject, targetNumber, body, thread);
      if (!isCurrent()) return created;
      update((current) => {
        const discussions = [...(current.discussions ?? []), created];
        return {
          ...current,
          discussions,
          comments: [...current.comments, ...created.notes],
          blockingDiscussionsResolved: syncBlockingResolved(
            discussions,
            current.commentsTruncated,
            current.blockingDiscussionsResolved,
          ),
        };
      });
      return created;
    } catch (err) {
      if (isCurrent()) {
        actionError.value = err instanceof Error ? err.message : "Не удалось отправить комментарий";
      }
      throw err;
    } finally {
      if (isCurrent()) submittingComment.value = false;
    }
  }

  async function runReply(discussionId: string, body: string) {
    if (replyingId.value) return;
    const targetProject = projectId();
    const targetNumber = number();
    const isCurrent = () => projectId() === targetProject && number() === targetNumber;
    actionError.value = "";
    replyingId.value = discussionId;
    try {
      const created = await replyWorkspacePullDiscussion(
        targetProject,
        targetNumber,
        discussionId,
        body,
      );
      if (!isCurrent()) return created;
      update((current) => ({
        ...current,
        discussions: (current.discussions ?? []).map((item) =>
          item.id === discussionId ? { ...item, notes: [...item.notes, created] } : item,
        ),
        comments: [...current.comments, created],
      }));
      return created;
    } catch (err) {
      if (isCurrent()) {
        actionError.value = err instanceof Error ? err.message : "Не удалось отправить ответ";
      }
      throw err;
    } finally {
      if (isCurrent()) replyingId.value = "";
    }
  }

  async function runResolve(discussionId: string, resolved: boolean) {
    if (resolvingId.value) return;
    const targetProject = projectId();
    const targetNumber = number();
    const isCurrent = () => projectId() === targetProject && number() === targetNumber;
    actionError.value = "";
    resolvingId.value = discussionId;
    try {
      const updated = await resolveWorkspacePullDiscussion(
        targetProject,
        targetNumber,
        discussionId,
        resolved,
      );
      if (!isCurrent()) return updated;
      update((current) => {
        const discussions = (current.discussions ?? []).map((item) =>
          item.id === discussionId ? updated : item,
        );
        return {
          ...current,
          discussions,
          blockingDiscussionsResolved: syncBlockingResolved(
            discussions,
            current.commentsTruncated,
            current.blockingDiscussionsResolved,
          ),
        };
      });
      return updated;
    } catch (err) {
      if (isCurrent()) {
        actionError.value =
          err instanceof Error ? err.message : "Не удалось изменить статус обсуждения";
      }
      throw err;
    } finally {
      if (isCurrent()) resolvingId.value = "";
    }
  }

  return {
    supportsWrite,
    canWrite,
    approvals,
    canApprove,
    canUnapprove,
    actionError,
    approving,
    submittingComment,
    replyingId,
    resolvingId,
    clearError,
    runApprove,
    runCreateComment,
    runReply,
    runResolve,
  };
}
