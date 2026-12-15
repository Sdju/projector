<script setup lang="ts">
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiHint from "../../../../../common/ui/UiHint.vue";
import UiMessage from "../../../../../common/ui/UiMessage.vue";
import UiStatusDot from "../../../../../common/ui/UiStatusDot.vue";
import { computed } from "vue";
import type {
  PullRequestFile,
  PullRequestReview,
} from "@ai-projector/core/modules/workspace/index.ts";
import { countRu } from "../../../../../common/utilities/plural.ts";
import { readoutLines, useTabReadout } from "../../../../../common/utilities/tab-readout.ts";
import {
  mergeStatusLabel,
  mergeStatusTone,
  PIPELINE_STATUS_LABEL,
} from "@ai-projector/core/modules/workspace/index.ts";
import {
  commandArgs,
  useCommandRegistrar,
  useCommandScope,
} from "../../../../../common/utilities/commands.ts";
import type { SidebarType } from "../../../../workspace-api/index.ts";
import { usePullActions } from "../lib/pull-actions.ts";
import { useTrackerDetail } from "../lib/tracker-detail.ts";
import { usePullDiffs } from "../lib/pull-diffs.ts";
import TrackerComments from "./TrackerComments.vue";
import TrackerDetail from "./TrackerDetail.vue";
import PullRequestDiscussions from "./PullRequestDiscussions.vue";
import PullRequestFiles from "./PullRequestFiles.vue";
import PullRequestPipeline from "./PullRequestPipeline.vue";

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
const REVIEW_LABEL: Record<PullRequestReview["state"], string> = {
  approved: "одобрил",
  changes_requested: "запросил изменения",
  commented: "прокомментировал",
  dismissed: "ревью отклонено",
  pending: "черновик ревью",
};
const FILE_MARK: Record<PullRequestFile["status"], string> = {
  added: "A",
  removed: "D",
  modified: "M",
  renamed: "R",
  copied: "C",
  changed: "M",
  unchanged: "·",
};
const filePath = (file: PullRequestFile) =>
  file.previousPath ? `${file.previousPath} → ${file.path}` : file.path;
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
register(
  "ide.mergeRequest.refresh",
  "Обновить merge request",
  "Перечитывает состояние, ревью, обсуждение и изменённые файлы merge request.",
  () => {
    clearError();
    reload();
  },
);
register(
  "ide.mergeRequest.files.open",
  "Дерево изменений merge request",
  "Открывает временный раздел боковой панели с деревом изменённых файлов merge request.",
  () => openChangesTree(),
);
register(
  "ide.mergeRequest.file.open",
  "Открыть изменения файла merge request",
  "Открывает файл merge request отдельной вкладкой base → head.",
  (value) => {
    const { path, pinned } = commandArgs(value);
    if (typeof path !== "string" || !path) throw new Error("Укажите path файла");
    openFile(path, pinned === true);
  },
  {
    path: "string: путь файла в merge request",
    pinned: "boolean (необязательно): true — постоянная вкладка",
  },
);
register(
  "ide.mergeRequest.file.toggle",
  "Раскрыть изменения файла merge request",
  "Раскрывает diff файла прямо в карточке merge request.",
  async (value) => {
    const { path, open } = commandArgs(value);
    if (typeof path !== "string" || !path) throw new Error("Укажите path файла");
    if (open !== undefined && typeof open !== "boolean")
      throw new Error("open должен быть boolean");
    await toggleFile(path, open as boolean | undefined);
  },
  { path: "string: путь файла", open: "boolean (необязательно): true/false" },
);
register(
  "ide.mergeRequest.files.toggleAll",
  "Раскрыть или свернуть все файлы merge request",
  "Раскрывает diff всех текстовых файлов merge request или сворачивает их.",
  async (value) => {
    const { open } = commandArgs(value);
    const expand = typeof open === "boolean" ? open : expanded.value.size === 0;
    if (!expand) {
      expanded.value.clear();
      return;
    }
    await Promise.all(textFiles.value.map((file) => toggleFile(file.path, true)));
  },
  { open: "boolean (необязательно): true — раскрыть всё, false — свернуть" },
);
register(
  "ide.mergeRequest.pipeline.open",
  "Открыть pipeline merge request",
  "Открывает вкладку последнего pipeline источника merge request.",
  () => openPipeline(),
);
register(
  "ide.mergeRequest.pipeline.job.open",
  "Открыть джоб merge request",
  "Открывает вкладку джоба pipeline merge request.",
  (value) => {
    const { id, title } = commandArgs(value);
    if (typeof id !== "number") throw new Error("Укажите номер джоба");
    openJob({ id, title: typeof title === "string" ? title : "" });
  },
  { id: "number: номер джоба", title: "string (необязательно): заголовок" },
);
commands.scope.registerCommand({
  id: "ide.mergeRequest.approve",
  title: "Одобрить merge request",
  description: "Ставит одобрение (Approve) на текущий merge request.",
  enabled: () => canApprove.value && !approving.value,
  run: () => runApprove(true),
});
commands.scope.registerCommand({
  id: "ide.mergeRequest.unapprove",
  title: "Снять одобрение merge request",
  description: "Снимает ваше одобрение (Unapprove) с текущего merge request.",
  enabled: () => canUnapprove.value && !approving.value,
  run: () => runApprove(false),
});
commands.scope.registerCommand({
  id: "ide.mergeRequest.comment.create",
  title: "Написать комментарий в merge request",
  description:
    "Добавляет комментарий или начинает новое обсуждение (требующее решения) в merge request.",
  arguments: {
    body: "string: текст комментария (Markdown)",
    thread: "boolean (необязательно): true — начать решаемое обсуждение (тред)",
  },
  enabled: () => canWrite.value && !submittingComment.value,
  run: (value) => {
    const { body, thread } = commandArgs(value);
    if (typeof body !== "string" || !body.trim()) throw new Error("Введите текст комментария");
    return runCreateComment(body, thread === true);
  },
});
commands.scope.registerCommand({
  id: "ide.mergeRequest.discussion.reply",
  title: "Ответить в обсуждении merge request",
  description: "Добавляет ответ в существующий тред обсуждения merge request.",
  arguments: {
    discussionId: "string: идентификатор обсуждения",
    body: "string: текст ответа (Markdown)",
  },
  enabled: () => canWrite.value && !replyingId.value,
  run: (value) => {
    const { discussionId, body } = commandArgs(value);
    if (typeof discussionId !== "string" || !discussionId)
      throw new Error("Укажите discussionId обсуждения");
    if (typeof body !== "string" || !body.trim()) throw new Error("Введите текст ответа");
    return runReply(discussionId, body);
  },
});
commands.scope.registerCommand({
  id: "ide.mergeRequest.discussion.resolve",
  title: "Решить или открыть обсуждение merge request",
  description: "Помечает обсуждение merge request как решённое или снимает решение.",
  arguments: {
    discussionId: "string: идентификатор обсуждения",
    resolved: "boolean: true — решить, false — открыть снова",
  },
  enabled: () => canWrite.value && !resolvingId.value,
  run: (value) => {
    const { discussionId, resolved } = commandArgs(value);
    if (typeof discussionId !== "string" || !discussionId)
      throw new Error("Укажите discussionId обсуждения");
    if (typeof resolved !== "boolean") throw new Error("Укажите resolved (true/false)");
    return runResolve(discussionId, resolved);
  },
});

// Что штатный агент видит во вкладке pull request: состояние, ветки, статистика, ревью и файлы.
useTabReadout(() => {
  const note = `${props.short} #${detail.value?.pull.number ?? props.number}`;
  if (error.value) return { note, text: `Ошибка: ${error.value}` };
  const data = detail.value;
  if (!data) return { note, text: "Загрузка…" };
  const pull = data.pull;
  const body = pull.body.length > 4000 ? `${pull.body.slice(0, 4000)}…` : pull.body;
  const reviews = data.reviews.map(
    (review) => `${REVIEW_LABEL[review.state]}: ${review.author.login}`,
  );
  const files = data.files.map((file) => `${FILE_MARK[file.status]} ${filePath(file)}`);
  const shown = files.slice(0, 100);
  const discussions = (data.discussions ?? []).map((item) => {
    const first = item.notes[0];
    const line = first?.position?.line ?? first?.position?.oldLine;
    const pos = first?.position ? ` [${first.position.path}${line ? `:${line}` : ""}]` : "";
    const status = item.resolvable ? (item.resolved ? "решено" : "не решено") : "комментарий";
    const author = first?.author.login ? `@${first.author.login}` : "";
    const preview = (first?.body ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    return `- [${item.id}] (${status}, сообщений: ${item.notes.length})${pos} ${author}: ${preview}`;
  });
  const shownDiscussions = discussions.slice(0, 50);
  return {
    note,
    text: readoutLines(
      `Состояние: ${stateLabel.value}`,
      `${pull.title} (#${pull.number})`,
      `Автор: ${pull.author.login}, создано ${pull.createdAt}`,
      `Ветки: ${pull.head} → ${pull.base}`,
      mergeStatus.value ? `Готовность: ${mergeStatusLabel(mergeStatus.value)}` : "",
      data.diffRefs
        ? `Diff: ${data.diffRefs.baseSha.slice(0, 7)}..${data.diffRefs.headSha.slice(0, 7)}`
        : "Diff ещё не подготовлен",
      `Коммитов: ${data.commits}, файлов: ${data.changedFiles}, +${data.additions} −${data.deletions}`,
      data.pipeline
        ? `Pipeline: #${data.pipeline.id} ${PIPELINE_STATUS_LABEL[data.pipeline.status]}`
        : "",
      reviewers.value.length
        ? `Ревьюеры: ${reviewers.value
            .map((reviewer) => `${reviewer.author.login}${reviewer.approved ? " (одобрил)" : ""}`)
            .join(", ")}`
        : "",
      pull.labels.length
        ? `Метки: ${pull.labels.map((label) => label.name).join(", ")}`
        : "Метки: нет",
      `Комментариев: ${data.comments.length}`,
      data.discussions?.some((item) => item.resolvable)
        ? `Обсуждений нерешённых: ${data.discussions.filter((item) => item.resolvable && !item.resolved).length} из ${data.discussions.filter((item) => item.resolvable).length}`
        : "",
      discussions.length
        ? `Обсуждения (${discussions.length}):\n${shownDiscussions.join("\n")}${
            discussions.length > shownDiscussions.length
              ? `\n… ещё ${discussions.length - shownDiscussions.length}`
              : ""
          }`
        : "",
      reviews.length ? `Ревью (${reviews.length}):\n${reviews.join("\n")}` : "Ревью: нет",
      files.length
        ? `Файлы (${files.length}):\n${shown.join("\n")}${
            files.length > shown.length ? `\n… ещё ${files.length - shown.length}` : ""
          }`
        : "Файлы: нет",
      data.filesTruncated
        ? `Файлы показаны не все (${data.files.length} из ${data.changedFiles}${data.changedFilesCapped ? "+" : ""}).`
        : "",
      data.commentsTruncated ? "Комментарии показаны не все." : "",
      body,
    ),
  };
});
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
      <p v-if="showMergeStatus" class="merge-status" :class="mergeStatusTone(mergeStatus)">
        <UiStatusDot :tone="mergeStatusTone(mergeStatus)" shrink />
        <span>{{ mergeStatusLabel(mergeStatus) }}</span>
        <span v-if="detail?.hasConflicts" class="conflict">конфликты</span>
        <span v-else-if="detail?.blockingDiscussionsResolved === false" class="conflict"
          >обсуждения не решены</span
        >
        <span v-if="approveHost === 'merge'" class="row-actions">
          <UiButton
            size="sm"
            :data-command="approveCommand"
            :busy="approving"
            @click="handleApproveClick(canApprove)"
          >
            {{ approveLabel }}
          </UiButton>
        </span>
      </p>
      <PullRequestPipeline
        v-if="pipeline"
        :project-id="projectId"
        :pipeline="pipeline"
        :host="host"
        @open-pipeline="emit('openPipeline', $event)"
        @open-job="openJob"
      >
        <template v-if="approveHost === 'pipeline'" #actions>
          <UiButton
            size="sm"
            :data-command="approveCommand"
            :busy="approving"
            @click="handleApproveClick(canApprove)"
          >
            {{ approveLabel }}
          </UiButton>
        </template>
      </PullRequestPipeline>
      <div v-if="hasReviewerLine" class="review-line">
        <span v-if="reviewers.length" class="approvals">Ревьюеры</span>
        <span v-for="reviewer in reviewers" :key="reviewer.author.login" class="reviewer">
          <span :class="{ approved: reviewer.approved }">{{ reviewer.author.login }}</span>
          <span class="reviewer-mark" :class="{ approved: reviewer.approved }">{{
            reviewer.approved ? "✓" : "○"
          }}</span>
        </span>
        <span v-if="approvals && approvals.required > 0" class="approval-quota">
          Одобрений: {{ approvals.approvedBy.length }} из {{ approvals.required }}
        </span>
        <span v-if="approveHost === 'review'" class="row-actions">
          <UiButton
            size="sm"
            :data-command="approveCommand"
            :busy="approving"
            @click="handleApproveClick(canApprove)"
          >
            {{ approveLabel }}
          </UiButton>
        </span>
      </div>
      <div v-if="approveHost === 'bar'" class="row-actions bar">
        <UiButton
          size="sm"
          :data-command="approveCommand"
          :busy="approving"
          @click="handleApproveClick(canApprove)"
        >
          {{ approveLabel }}
        </UiButton>
      </div>
      <UiMessage v-if="actionError" tone="danger" role="alert" class="action-error">
        {{ actionError }}
      </UiMessage>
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
.merge-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: var(--sp-2) 0 0;
  padding: var(--sp-1) var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.merge-status.success {
  color: var(--run);
}
.merge-status.warning {
  color: var(--warn);
}
.merge-status.danger {
  color: var(--err);
}
.conflict {
  color: var(--err);
}
.review-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: var(--sp-2) 0 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  margin-left: auto;
}
.row-actions.bar {
  margin-top: var(--sp-2);
  justify-content: flex-end;
}
.approval-quota {
  color: var(--muted);
}
.action-error {
  margin-top: var(--sp-2);
}
.approvals {
  color: var(--text-2);
}
.reviewer {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-family: var(--mono);
}
.reviewer .approved {
  color: var(--run);
}
.reviewer-mark {
  color: var(--faint);
}
.reviewer-mark.approved {
  color: var(--run);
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
