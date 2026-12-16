<script setup lang="ts">
import UiHint from "../../../../../common/ui/UiHint.vue";
import { computed } from "vue";
import { countRu } from "../../../../../common/utilities/plural.ts";
import { useTabReadout } from "../../../../../common/utilities/tab-readout.ts";
import { useCommandRegistrar, useCommandScope } from "../../../../../common/utilities/commands.ts";
import type { SidebarType } from "../../../../workspace-api/index.ts";
import { usePullActions } from "../lib/pull-actions.ts";
import { useTrackerDetail } from "../lib/tracker-detail.ts";
import { usePullDiffs } from "../lib/pull-diffs.ts";
import { registerPullCommands } from "../lib/pull-commands.ts";
import { pullReadout, REVIEW_LABEL } from "../lib/pull-readout.ts";
import TrackerComments from "./TrackerComments.vue";
import TrackerDetail from "./TrackerDetail.vue";
import PullRequestDiscussions from "./PullRequestDiscussions.vue";
import PullRequestFiles from "./PullRequestFiles.vue";
import PullRequestSummary from "./PullRequestSummary.vue";

/** Вкладка pull request: метаданные, Markdown-описание, ревью, обсуждение и изменённые файлы. */
const props = withDefaults(
  defineProps<{
    projectId: string;
    number: number;
    /** Хост в ссылке «на …» и подсказках: «GitHub» или «GitLab». */
    host?: string;
    /** Короткая подпись в readout: «PR» у GitHub, «MR» у GitLab. */
    short?: string;
    noun?: string;
    /** Workspace actions: a temporary tree section and a base → head file tab. */
    onOpenSection?: (type: SidebarType) => void;
    onOpenPullFile?: (
      number: number,
      path: string,
      head?: string,
      pinned?: boolean,
      base?: string,
    ) => void;
    onOpenJob?: (job: { id: number; title: string }) => void;
  }>(),
  { host: "GitHub", short: "PR", noun: "pull request" },
);
const emit = defineEmits<{
  open: [path: string];
  openPipeline: [pipeline: { id: number; title?: string }];
}>();
const { detail, loading, error, reload, update } = useTrackerDetail(
  () => props.projectId,
  () => props.number,
  "pull",
  `Не удалось открыть ${props.noun}`,
);
const {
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
} = usePullActions(
  () => props.projectId,
  () => props.number,
  detail,
  update,
);
const baseSha = computed(() => detail.value?.diffRefs?.baseSha ?? "");
const headSha = computed(() => detail.value?.diffRefs?.headSha ?? "");
const mergeStatus = computed(() => detail.value?.mergeStatus ?? "");
const {
  expanded,
  heights,
  diffs,
  toggle: toggleFile,
} = usePullDiffs(
  () => props.projectId,
  () => props.number,
  () => headSha.value,
  () => baseSha.value,
);
const textFiles = computed(() =>
  (detail.value?.files ?? []).filter((file) => !file.binary && !file.tooLarge),
);
const commands = useCommandScope(`merge-request:${props.projectId}:${props.number}`, () => ({
  surface: "merge-request",
  projectId: props.projectId,
  number: props.number,
}));
const register = useCommandRegistrar(commands.scope);

const STATE_LABEL = { open: "открыт", closed: "закрыт", merged: "влит" } as const;
const reviews = computed(() =>
  (detail.value?.reviews ?? []).map((item) => ({
    ...item,
    at: item.submittedAt,
    badge: REVIEW_LABEL[item.state],
    badgeClass: item.state,
  })),
);
const comments = computed(() =>
  (detail.value?.comments ?? []).map((item) => ({ ...item, at: item.createdAt })),
);
const stateLabel = computed(() => {
  const pull = detail.value?.pull;
  return pull?.draft && pull.state === "open" ? "черновик" : STATE_LABEL[pull?.state ?? "open"];
});
const pipeline = computed(() => detail.value?.pipeline ?? null);
const approvedLogins = computed(
  () => new Set((detail.value?.reviews ?? []).map((review) => review.author.login)),
);
/** Reviewers with the state the approvals endpoint exposes; approvers missing from the list are added. */
const reviewers = computed(() => {
  const seen = new Set<string>();
  const rows = (detail.value?.reviewers ?? []).map((author) => {
    seen.add(author.login);
    return { author, approved: approvedLogins.value.has(author.login) };
  });
  for (const author of detail.value?.approvals?.approvedBy ?? []) {
    if (seen.has(author.login)) continue;
    seen.add(author.login);
    rows.push({ author, approved: true });
  }
  return rows.sort((left, right) => Number(right.approved) - Number(left.approved));
});
const showMergeStatus = computed(() => {
  const status = mergeStatus.value;
  if (!status) return false;
  return !(detail.value?.pull.draft && status === "draft_status");
});
const hasReviewerLine = computed(
  () => reviewers.value.length > 0 || (approvals.value?.required ?? 0) > 0,
);
const canActOnReview = computed(() => canApprove.value || canUnapprove.value);
const approveHost = computed(() => {
  if (!canActOnReview.value) return null;
  if (hasReviewerLine.value) return "review";
  if (showMergeStatus.value) return "merge";
  if (pipeline.value) return "pipeline";
  return "bar";
});
const approveLabel = computed(() => (canUnapprove.value ? "Снять одобрение" : "Одобрить"));
const approveCommand = computed(() =>
  canUnapprove.value ? "ide.mergeRequest.unapprove" : "ide.mergeRequest.approve",
);
const openPipeline = () => {
  if (pipeline.value) emit("openPipeline", { id: pipeline.value.id, title: pipeline.value.name });
};
const openChangesTree = () => {
  const detailValue = detail.value;
  props.onOpenSection?.({
    id: `merge-request-files:${props.number}`,
    title: `Изменения !${props.number}`,
    source: "Только чтение · MR",
    group: "merge-requests",
    kind: "merge-request-files",
    params: {
      number: props.number,
      head: headSha.value,
      ...(detailValue
        ? {
            snapshot: {
              files: detailValue.files,
              changedFiles: detailValue.changedFiles,
              changedFilesCapped: detailValue.changedFilesCapped === true,
              filesTruncated: detailValue.filesTruncated,
              ...(detailValue.diffRefs ? { diffRefs: detailValue.diffRefs } : {}),
            },
          }
        : {}),
    },
    closable: true,
  });
};
const openFile = (path: string, pinned = false) =>
  props.onOpenPullFile?.(props.number, path, headSha.value, pinned, baseSha.value);
const openJob = (job: { id: number; title: string }) => props.onOpenJob?.(job);

async function handleCreateComment(payload: { body: string; thread: boolean; done: () => void }) {
  try {
    await commands.run("ide.mergeRequest.comment.create", {
      body: payload.body,
      thread: payload.thread,
    });
    payload.done();
  } catch {
    /* Ошибка показана в actionError. */
  }
}

async function handleReply(payload: { discussionId: string; body: string; done: () => void }) {
  try {
    await commands.run("ide.mergeRequest.discussion.reply", {
      discussionId: payload.discussionId,
      body: payload.body,
    });
    payload.done();
  } catch {
    /* Ошибка показана в actionError. */
  }
}

async function handleResolve(payload: { discussionId: string; resolved: boolean }) {
  try {
    await commands.run("ide.mergeRequest.discussion.resolve", payload);
  } catch {
    /* Ошибка показана в actionError. */
  }
}

async function handleApproveClick(approve: boolean) {
  try {
    await commands.run(approve ? "ide.mergeRequest.approve" : "ide.mergeRequest.unapprove");
  } catch {
    /* Ошибка показана в actionError. */
  }
}
registerPullCommands({
  scope: commands.scope,
  register,
  clearError,
  reload,
  openChangesTree,
  openFile,
  textFiles,
  expanded,
  toggleFile,
  openPipeline,
  openJob,
  canApprove,
  canUnapprove,
  approving,
  canWrite,
  submittingComment,
  replyingId,
  resolvingId,
  runApprove,
  runCreateComment,
  runReply,
  runResolve,
});

// Что штатный агент видит во вкладке pull request: состояние, ветки, статистика, ревью и файлы.
useTabReadout(() =>
  pullReadout({
    short: props.short ?? "PR",
    number: props.number,
    error: error.value,
    detail: detail.value,
    stateLabel: stateLabel.value,
    mergeStatus: mergeStatus.value,
    reviewers: reviewers.value,
  }),
);
</script>

<template>
  <TrackerDetail
    :project-id="projectId"
    :loading="loading"
    :error="error"
    :ready="!!detail"
    :noun="noun"
    :state="detail?.pull.state ?? ''"
    :state-label="stateLabel"
    :title="detail?.pull.title ?? ''"
    :number="detail?.pull.number ?? number"
    :author="detail?.pull.author ?? { login: '', avatarUrl: '' }"
    :created-at="detail?.pull.createdAt ?? ''"
    :html-url="detail?.pull.htmlUrl ?? ''"
    :labels="detail?.pull.labels ?? []"
    :body="detail?.pull.body ?? ''"
    :reactions="detail?.pull.reactions ?? []"
    :host="host"
    @open="emit('open', $event)"
  >
    <template #meta>
      <span class="branches">{{ detail?.pull.head }} → {{ detail?.pull.base }}</span>
    </template>
    <template #summary>
      <PullRequestSummary
        :project-id="projectId"
        :host="host"
        :detail="detail"
        :pipeline="pipeline"
        :merge-status="mergeStatus"
        :show-merge-status="showMergeStatus"
        :approve-host="approveHost"
        :approve-label="approveLabel"
        :approve-command="approveCommand"
        :approving="approving"
        :can-approve="canApprove"
        :has-reviewer-line="hasReviewerLine"
        :reviewers="reviewers"
        :approvals="approvals"
        :action-error="actionError"
        @open-pipeline="emit('openPipeline', $event)"
        @open-job="openJob"
        @approve="handleApproveClick"
      />
    </template>
    <template #stats>
      <p v-if="detail" class="stats">
        <span>{{ countRu(detail.commits, "коммит", "коммита", "коммитов") }}</span>
        <span
          >{{ countRu(detail.changedFiles, "файл", "файла", "файлов")
          }}{{ detail.changedFilesCapped ? "+" : "" }}</span
        >
        <span class="add">+{{ detail.additions }}</span>
        <span class="del">−{{ detail.deletions }}</span>
      </p>
    </template>
    <TrackerComments
      v-if="reviews.length"
      :project-id="projectId"
      title="Ревью"
      :items="reviews"
      @open="emit('open', $event)"
    />
    <PullRequestFiles
      v-if="detail"
      :files="detail.files"
      :changed-files="detail.changedFiles"
      :changed-files-capped="detail.changedFilesCapped"
      :files-truncated="detail.filesTruncated"
      :diff-refs="detail.diffRefs"
      :host="host"
      :expanded="expanded"
      :heights="heights"
      :diffs="diffs"
      @toggle="(path, open) => commands.run('ide.mergeRequest.file.toggle', { path, open })"
      @toggle-all="commands.run('ide.mergeRequest.files.toggleAll')"
      @open="openFile"
      @open-tree="commands.run('ide.mergeRequest.files.open')"
      @resize="(path, height) => (heights[path] = height)"
    />
    <PullRequestDiscussions
      v-if="detail && detail.discussions !== undefined"
      :key="`${projectId}:${number}`"
      :project-id="projectId"
      :discussions="detail.discussions"
      :can-write="canWrite"
      :supports-write="supportsWrite"
      :can-open-diff="!!detail.diffRefs"
      :host="host"
      :submitting-comment="submittingComment"
      :replying-id="replyingId"
      :resolving-id="resolvingId"
      @open="emit('open', $event)"
      @open-file="openFile"
      @create-comment="handleCreateComment"
      @reply="handleReply"
      @resolve="handleResolve"
    />
    <TrackerComments
      v-else
      :project-id="projectId"
      title="Обсуждение"
      empty="Комментариев нет"
      :items="comments"
      @open="emit('open', $event)"
    />
    <UiHint
      size="xs"
      leading="inherit"
      :space-before="2"
      v-if="detail?.commentsTruncated"
      class="note"
    >
      Показаны первые 500 комментариев. Откройте {{ noun }} на {{ host }}, чтобы увидеть все.
    </UiHint>
  </TrackerDetail>
</template>

<style scoped>
.branches {
  font-family: var(--mono);
  color: var(--text-2);
}
.stats {
  display: flex;
  gap: var(--sp-2);
  margin: var(--sp-2) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.add {
  color: var(--run);
  font-family: var(--mono);
}
.del {
  color: var(--err);
  font-family: var(--mono);
}
</style>
