<script setup lang="ts">
import { ProjectorIcon } from "../../../../ui/icons/index.ts";
import { computed } from "vue";
import { UiButton } from "../../../../ui/UiButton/index.ts";
import { formatElapsed, useElapsedClock } from "../../../../agent-core/index.ts";
import { failureTitle } from "@ai-projector/core/modules/agent-failure/index.ts";
import type { InboxItem } from "../model/inbox.ts";
import AgentInboxEntry from "./AgentInboxEntry.vue";
import AgentJobRequests from "./AgentJobRequests.vue";
import AgentRunRequests from "./AgentRunRequests.vue";
import AgentItemRequest from "./AgentItemRequest.vue";

const props = defineProps<{
  item: InboxItem;
  href?: string;
  busy?: boolean;
  unread?: boolean;
  acknowledgeable?: boolean;
}>();
const emit = defineEmits<{ open: [MouseEvent]; stop: []; answered: []; read: [] }>();
const now = useElapsedClock();

const labels: Record<InboxItem["status"], string> = {
  queued: "в очереди",
  running: "работает",
  "needs-user": "ждёт вас",
  done: "готово",
  error: "ошибка",
  stopped: "остановлено",
};
const statusLabel = computed(() =>
  props.item.awaitingReply ? "ждёт ответа" : labels[props.item.status],
);
const tone = computed<"danger" | "warning" | "success" | "faint">(() => {
  if (props.item.status === "error") return "danger";
  if (props.item.category === "attention") return "warning";
  if (props.item.category === "working" || props.unread) return "success";
  return "faint";
});
const canStop = computed(
  () =>
    props.item.kind !== "item" &&
    (props.item.status === "running" ||
      props.item.status === "queued" ||
      (props.item.status === "needs-user" && !props.item.awaitingReply)),
);
const what = computed(() =>
  props.item.kind === "job" ? "задание" : props.item.kind === "item" ? "обязательство" : "чат",
);
const when = computed(() => {
  if (props.item.category === "working" && props.item.startedAt !== undefined)
    return formatElapsed(now.value - props.item.startedAt);
  const at = props.item.endedAt ?? props.item.startedAt ?? props.item.createdAt;
  return new Date(at).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
});
const meta = computed(() => `${props.item.agent} · ${statusLabel.value} · ${when.value}`);

const requestNote = computed(() => {
  if (props.item.kind === "item") {
    if (props.item.item?.status !== "needs-user") return "";
    return props.item.item.question || "Бот ждёт вашего ответа по обязательству";
  }
  if (props.item.awaitingReply && !props.item.pending.length)
    return "Агент отправил форму и ждёт вашего ответа";
  const card = props.item.pending[0];
  if (!card) return "";
  if (card.kind === "permission" && card.judge)
    return `Судья ${card.judge.score}/5 (${card.judge.label}) · ${card.judge.reason}`;
  if (card.kind === "question") return "Агент задаёт вопрос и ждёт ответа";
  if (card.kind === "secret") return `Агент запрашивает секрет: ${card.title}`;
  return `Агент ждёт разрешения: ${card.title}`;
});
</script>

<template>
  <AgentInboxEntry
    :href="href"
    :read="tone === 'faint'"
    :tone="tone"
    :topic="item.topic || `Работа без темы (${what})`"
    :topic-title="item.topic"
    :meta="meta"
    :link-title="item.projectPath ? undefined : 'Проект не найден в каталоге этого устройства'"
    command="ide.inbox.work.open"
    @open="emit('open', $event)"
  >
    <span v-if="item.job?.canvasTask && item.pending.length" class="note warn"
      >Ответить на Canvas задачи</span
    >
    <span v-else-if="requestNote" class="note warn">{{ requestNote }}</span>
    <span v-if="item.error && item.status === 'error'" class="note err">
      {{ item.failure ? failureTitle(item.failure) + ": " : "" }}{{ item.error }}
    </span>
    <span
      v-else-if="item.resultPreview && (item.status === 'done' || item.awaitingReply)"
      class="preview"
      :title="item.resultPreview"
    >
      {{ item.resultPreview }}
    </span>
    <span v-if="item.pending.length" class="note warn">
      {{ item.pending.length }} {{ item.pending.length === 1 ? "запрос" : "запроса" }}
    </span>

    <template v-if="canStop || acknowledgeable" #actions>
      <UiButton
        v-if="canStop"
        shape="icon"
        size="sm"
        tone="danger"
        :title="item.kind === 'job' ? 'Остановить задание' : 'Прервать ответ'"
        :aria-label="item.kind === 'job' ? 'Остановить задание' : 'Прервать ответ'"
        :busy="busy"
        @click="emit('stop')"
      >
        <ProjectorIcon name="square" aria-hidden="true" />
      </UiButton>
      <UiButton
        v-if="acknowledgeable"
        shape="icon"
        size="sm"
        title="Отметить прочитанным"
        aria-label="Отметить прочитанным"
        @click="emit('read')"
      >
        <ProjectorIcon name="check" aria-hidden="true" />
      </UiButton>
    </template>

    <template #footer>
      <AgentJobRequests
        v-if="item.job && !item.job.canvasTask && item.pending.length"
        class="requests"
        compact
        :jobs="[item.job]"
        :base="item.sourceBase || undefined"
        @answered="emit('answered')"
      />
      <AgentRunRequests
        v-else-if="item.kind === 'run' && item.pending.length"
        class="requests"
        compact
        :pending="item.pending"
        :agent="item.agent"
        :base="item.sourceBase || undefined"
        @answered="emit('answered')"
      />
      <AgentItemRequest
        v-else-if="item.kind === 'item' && item.item && item.item.status === 'needs-user'"
        class="requests"
        compact
        :item="item.item"
        :base="item.sourceBase || undefined"
        @answered="emit('answered')"
      />
    </template>
  </AgentInboxEntry>
</template>

<style scoped>
.requests {
  grid-column: 1 / -1;
  margin: 0 var(--sp-3) var(--sp-3);
}
.requests :deep(.secret.ui-card) {
  font-size: var(--fs-xs);
}
</style>
