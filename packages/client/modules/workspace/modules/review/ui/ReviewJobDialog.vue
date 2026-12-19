<script setup lang="ts">
import { ProjectorIcon } from "../../../../ui/icons/index.ts";
import { UiButton } from "../../../../ui/UiButton/index.ts";
import { UiControl, type UiControlHandle } from "../../../../ui/UiControl/index.ts";
import { UiDialog } from "../../../../ui/UiDialog/index.ts";
import { UiDialogActions } from "../../../../ui/UiDialogActions/index.ts";
import { UiHeading } from "../../../../ui/UiHeading/index.ts";
import { UiLabel } from "../../../../ui/UiLabel/index.ts";
import { UiMessage } from "../../../../ui/UiMessage/index.ts";
import { computed, nextTick, ref, useId, watch } from "vue";
import {
  loadReviewRoleExecutors,
  reviewAgentExecutors,
  type ReviewJobExecutor,
} from "../lib/review-job.ts";
import { formatCommentCount, formatFileCount } from "../lib/review-message.ts";
import type { ReviewSession } from "../lib/review-session.ts";

const props = defineProps<{
  projectId: string;
  review: ReviewSession;
  run: (id: string, args?: unknown) => unknown;
}>();

const dialog = ref<InstanceType<typeof UiDialog>>();
const selectControl = ref<UiControlHandle>();
const titleId = useId();
const selectId = useId();
const executors = ref<ReviewJobExecutor[]>([]);
const loading = ref(false);
const loadError = ref("");
const selectedIndex = ref("");
let generation = 0;

const agentRows = computed(() =>
  executors.value.flatMap((executor, index) =>
    executor.kind === "agent" ? [{ executor, index }] : [],
  ),
);
const roleRows = computed(() =>
  executors.value.flatMap((executor, index) =>
    executor.kind === "role" ? [{ executor, index }] : [],
  ),
);
const selectedExecutor = computed(() => {
  if (selectedIndex.value === "") return undefined;
  const index = Number(selectedIndex.value);
  return Number.isInteger(index) ? executors.value[index] : undefined;
});
const commentCount = computed(() => props.review.comments.value.length);
const fileCount = computed(
  () => new Set(props.review.comments.value.map((comment) => comment.path)).size,
);
const summary = computed(
  () => `${formatCommentCount(commentCount.value)} · ${formatFileCount(fileCount.value)}`,
);

async function loadExecutors() {
  const current = ++generation;
  const agents = reviewAgentExecutors();
  loading.value = true;
  loadError.value = "";
  try {
    const roles = await loadReviewRoleExecutors(props.projectId);
    if (current !== generation) return;
    executors.value = [...agents, ...roles];
  } catch (error) {
    if (current !== generation) return;
    executors.value = agents;
    loadError.value =
      error instanceof Error ? error.message : "Не удалось прочитать доступные роли";
  } finally {
    if (current === generation) loading.value = false;
  }
}

watch(
  () => props.review.jobDialogOpen.value,
  async (open) => {
    if (!open) {
      generation++;
      dialog.value?.close();
      return;
    }
    selectedIndex.value = "";
    loadError.value = "";
    executors.value = reviewAgentExecutors();
    void loadExecutors();
    await nextTick();
    if (!props.review.jobDialogOpen.value) return;
    if (dialog.value && !dialog.value.element?.open) dialog.value.open();
    await nextTick();
    selectControl.value?.focus();
  },
  { immediate: true },
);

function cancel() {
  props.run("ide.review.toJob.cancel");
}

function submit() {
  const executor = selectedExecutor.value;
  if (!executor || props.review.jobStarting.value) return;
  props.run(
    "ide.review.toJob",
    executor.kind === "role" ? { role: executor.id } : { agent: executor.id },
  );
}
</script>

<template>
  <UiDialog
    ref="dialog"
    class="review-job-dialog"
    width="540px"
    :labelledby="titleId"
    dismiss-on-backdrop
    @cancel.prevent="cancel"
  >
    <form class="job-form" @submit.prevent="submit">
      <UiHeading :id="titleId" :space-after="2">Исправить замечания в фоне</UiHeading>
      <p class="job-lead">
        {{ summary }} уйдут отдельным фоновым заданием выбранному исполнителю. После запуска
        откроется вкладка задания.
      </p>

      <UiMessage as="div" class="job-warning" tone="warning" variant="note" :padding="3" wrap>
        <strong>Агент работает в текущей папке.</strong>
        Задание запускается без изолированной копии: агент увидит текущие файлы проекта и сможет
        изменить незакоммиченные правки. Копия от HEAD их не содержит, поэтому роли с изолированной
        копией недоступны для выбора.
      </UiMessage>

      <UiLabel size="xs" tone="muted" :for="selectId" :space-after="2">Исполнитель</UiLabel>
      <UiControl
        ref="selectControl"
        as="select"
        :id="selectId"
        v-model="selectedIndex"
        required
        :disabled="props.review.jobStarting.value || loading"
      >
        <option value="" disabled>Выберите внешнего агента или роль</option>
        <optgroup v-if="agentRows.length" label="Внешние агенты">
          <option
            v-for="row in agentRows"
            :key="`${row.executor.kind}:${row.executor.id}`"
            :value="String(row.index)"
          >
            {{ row.executor.title }} — {{ row.executor.hint }}
          </option>
        </optgroup>
        <optgroup v-if="roleRows.length" label="Роли без изолированной копии">
          <option
            v-for="row in roleRows"
            :key="`${row.executor.kind}:${row.executor.id}`"
            :value="String(row.index)"
          >
            {{ row.executor.title }} — {{ row.executor.hint }}
          </option>
        </optgroup>
      </UiControl>
      <p class="job-hint">
        Роль передаёт агенту свои модель, режим, промпт и навыки; внешний агент запускается с
        настройками по умолчанию.
      </p>

      <p v-if="loading" class="job-note" role="status">Загружаем роли…</p>
      <UiMessage v-if="loadError" tone="warning" size="xs" wrap role="status">
        Не удалось загрузить роли: {{ loadError }}. Доступны только внешние агенты.
      </UiMessage>
      <UiMessage v-if="!loading && !executors.length" tone="warning" size="xs" wrap role="status">
        Нет доступных исполнителей: нужен внешний агент или chat-роль без изолированной копии.
      </UiMessage>
      <UiMessage v-if="review.jobError.value" tone="danger" size="xs" wrap role="alert">
        {{ review.jobError.value }}
      </UiMessage>

      <UiDialogActions>
        <UiButton :disabled="review.jobStarting.value" @click="cancel">Отмена</UiButton>
        <UiButton
          type="submit"
          appearance="solid"
          :busy="review.jobStarting.value"
          :disabled="!selectedExecutor || review.jobStarting.value"
        >
          <ProjectorIcon name="play" aria-hidden="true" />
          Запустить в текущей папке
        </UiButton>
      </UiDialogActions>
    </form>
  </UiDialog>
</template>

<style scoped>
.job-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.job-lead,
.job-hint,
.job-note {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}
.job-warning {
  margin-bottom: var(--sp-1);
  border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--warn) 7%, var(--bg-2));
  color: var(--text-2);
  line-height: var(--lh);
}
.job-warning strong {
  color: var(--text);
}
.job-error {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
