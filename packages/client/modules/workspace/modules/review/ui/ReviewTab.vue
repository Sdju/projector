<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiArticle from "../../../../../common/ui/UiArticle.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiViewerPage from "../../../../../common/ui/UiViewerPage.vue";
import { computed, inject, ref } from "vue";
import { readoutLines, useTabReadout } from "../../../../../common/utilities/tab-readout.ts";
import { useFileIconTheme } from "../../../../file-icons/index.ts";
import { formatCommentCount, formatFileCount, formatLineRange } from "../lib/review-message.ts";
import { groupReviewComments, reviewStatusOf } from "../lib/review-groups.ts";
import { reviewSessionKey } from "../lib/review-session.ts";
import ReviewAgentBanner from "./ReviewAgentBanner.vue";
import ReviewFileGroup from "./ReviewFileGroup.vue";

const props = defineProps<{
  projectId: string;
  run: (id: string, args?: unknown) => unknown;
}>();
const review = inject(reviewSessionKey);
if (!review) throw new Error("Review session is not provided");

const { resolver } = useFileIconTheme();
const editingId = ref<string>();
const onlyOpen = ref(false);

const visibleComments = computed(() =>
  onlyOpen.value
    ? review.comments.value.filter((item) => reviewStatusOf(item) === "open")
    : review.comments.value,
);
const openCount = computed(
  () => review.comments.value.filter((item) => reviewStatusOf(item) === "open").length,
);
const groups = computed(() =>
  groupReviewComments(visibleComments.value).map((group) => ({
    ...group,
    icon: resolver.value.resolve({ name: group.name, path: group.path, directory: false }, false),
  })),
);
const totalCount = computed(() => review.comments.value.length);
const fileCount = computed(() => new Set(review.comments.value.map((item) => item.path)).size);

useTabReadout(() => {
  const comments = review.comments.value;
  const lines = comments.map(
    (comment) => `${comment.path}:${formatLineRange(comment.from, comment.to)}\n${comment.text}`,
  );
  return {
    note: "Ревью изменений",
    text: readoutLines(
      comments.length ? `Замечания (${comments.length}):\n${lines.join("\n\n")}` : "Замечаний нет",
    ),
  };
});
</script>

<template>
  <UiViewerPage class="review-tab">
    <UiArticle :width="760">
      <header class="review-head">
        <div class="summary">
          <template v-if="totalCount">
            <span class="summary-main">{{ formatCommentCount(totalCount) }}</span>
            <span class="summary-sep" aria-hidden="true">·</span>
            <span class="summary-sub">{{ formatFileCount(fileCount) }}</span>
            <span v-if="review.sentAt.value" class="sent-badge">
              <ProjectorIcon name="check" aria-hidden="true" />
              в чате
            </span>
          </template>
          <span v-else class="summary-sub">Нет замечаний</span>
        </div>
        <div class="actions">
          <UiButton
            size="sm"
            :appearance="totalCount ? 'quiet' : 'solid'"
            :busy="review.agentRunning.value"
            :disabled="review.agentRunning.value"
            title="Запустить ревью изменений агентом (слот review.diff)"
            data-command="ide.review.agent.run"
            @click="run('ide.review.agent.run')"
          >
            <ProjectorIcon name="sparkles" class="btn-icon" aria-hidden="true" />
            Ревью агентом
          </UiButton>
          <UiButton
            shape="icon"
            size="sm"
            appearance="quiet"
            tone="muted"
            title="Настроить слот workflow (review.diff)"
            aria-label="Настроить слот workflow"
            data-command="ide.review.workflow.slots"
            @click="run('ide.review.workflow.slots')"
          >
            <ProjectorIcon name="workflow" class="btn-icon" aria-hidden="true" />
          </UiButton>
          <template v-if="totalCount">
            <UiButton
              size="sm"
              :active="onlyOpen"
              :aria-pressed="onlyOpen"
              title="Показать только открытые замечания"
              @click="onlyOpen = !onlyOpen"
            >
              Только открытые ({{ openCount }})
            </UiButton>
            <UiButton
              size="sm"
              appearance="quiet"
              tone="muted"
              title="Удалить все замечания"
              data-command="ide.review.clear"
              @click="run('ide.review.clear')"
            >
              Очистить
            </UiButton>
            <UiButton
              size="sm"
              appearance="solid"
              title="Положить замечания в черновик чата агента"
              data-command="ide.review.toChat"
              @click="run('ide.review.toChat')"
            >
              <ProjectorIcon name="message-square-share" class="btn-icon" aria-hidden="true" />
              В чат
            </UiButton>
          </template>
        </div>
      </header>

      <ReviewAgentBanner :review="review" :run="run" />

      <div v-if="!totalCount && !review.agentRunning.value" class="empty">
        <ProjectorIcon name="message-square-plus" class="empty-icon" aria-hidden="true" />
        <p class="empty-title">Замечаний пока нет</p>
        <p class="empty-hint">
          Запустите ревью агентом или откройте diff в панели Git — нажмите «+» рядом с номером
          строки либо выделите фрагмент кода.
        </p>
      </div>

      <div v-else-if="totalCount" class="groups">
        <ReviewFileGroup
          v-for="group in groups"
          :key="group.key"
          :group="group"
          :review="review"
          :run="run"
          :editing-id="editingId"
          @start-edit="editingId = $event"
          @end-edit="editingId = undefined"
        />
      </div>
    </UiArticle>
  </UiViewerPage>
</template>

<style scoped>
.review-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding-bottom: var(--sp-3);
  margin-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.summary {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
}
.summary-main {
  font-weight: 500;
  color: var(--text);
}
.summary-sep,
.summary-sub {
  color: var(--muted);
}
.sent-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: var(--sp-1);
  padding: 1px 7px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--run) 14%, transparent);
  color: var(--run);
  font-size: var(--fs-2xs);
}
.sent-badge svg {
  width: 11px;
  height: 11px;
}
.actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  padding: var(--sp-6) var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
  color: var(--muted);
}
.empty-icon {
  width: 22px;
  height: 22px;
  color: var(--faint);
  margin-bottom: 2px;
}
.empty-title {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--text-2);
}
.empty-hint {
  margin: 0;
  max-width: 420px;
  font-size: var(--fs-xs);
  line-height: var(--lh);
  color: var(--muted);
}
.groups {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
</style>
