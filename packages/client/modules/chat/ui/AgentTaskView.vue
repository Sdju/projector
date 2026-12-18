<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed } from "vue";
import { zenMode } from "../../../common/utilities/zen-mode.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import { useElapsedClock } from "../../agent-core/index.ts";
import {
  resolveTaskRun,
  taskElapsed,
  taskRunParts,
  taskStatusLabel,
  type AgentTaskDetail,
} from "../../agent-core/index.ts";
import { useOptionalIdeCommands } from "../../ide/index.ts";
import { provideChatContext } from "../model/chat-link-actions.ts";
import { useTaskLens } from "../model/task-lens.ts";
import type { AgentBackendId, AgentSelection } from "../../agent-core/index.ts";
import AgentLensPanel from "./AgentLens.vue";
import AgentTaskFrame from "./AgentTaskFrame.vue";
import AgentTurn from "./AgentTurn.vue";
import AgentCodeBlock from "./AgentCodeBlock.vue";
import AgentToolCall from "./AgentToolCall.vue";

/** A task as a read-only chat: the assignment, what the subagent did and how it ended. */
const props = defineProps<{
  detail: AgentTaskDetail;
  embedded?: boolean;
  projectId: string;
  backend: AgentBackendId;
  selection?: AgentSelection;
}>();
const emit = defineEmits<{ back: []; tab: [] }>();

// Pictures read by the subagent resolve against the project, as in a chat answer.
const ide = useOptionalIdeCommands();
provideChatContext(props.projectId, ide?.api);

const task = computed(() => props.detail.task);
const now = useElapsedClock();
const run = computed(() =>
  taskRunParts(resolveTaskRun(task.value, props.detail.call?.input)).join(" · "),
);
const meta = computed(() =>
  [
    taskStatusLabel[task.value.status],
    task.value.background ? "в фоне" : "",
    task.value.tools ? `вызовов: ${task.value.tools}` : "",
    taskElapsed(task.value, now.value),
  ]
    .filter(Boolean)
    .join(" · "),
);
// The agent's own wording; the call's input is the fallback (it may be an empty object).
const assignment = computed(() => {
  if (task.value.prompt) return task.value.prompt;
  const input = props.detail.call?.input?.trim() ?? "";
  return input && input !== "{}" ? input : "";
});
// Tasks saved before the session was recorded: the launch result of the call names it.
const sessionId = computed(
  () =>
    task.value.session ?? /"sessionID"\s*:\s*"([^"]+)"/.exec(props.detail.call?.detail ?? "")?.[1],
);
// The conversation of the subagent's own session, read from the agent; refreshed while it works.
const { lens, turns, loadError, toggleLens } = useTaskLens({
  backend: () => props.backend,
  projectId: () => props.projectId,
  session: () => sessionId.value,
  running: () => task.value.status === "running",
  lastTool: () => task.value.lastTool,
  selection: () => props.selection,
  auto: true,
});

// A background task's own call only reports that it started: its result is not the outcome.
const outcome = computed(() => {
  const { call } = props.detail;
  if (task.value.status === "running") return "";
  if (task.value.summary) return task.value.summary;
  return call && !task.value.background ? call.detail : "";
});
</script>

<template>
  <AgentTaskFrame
    class="task-view"
    label="Задача агента"
    :title="task.title || 'Задача'"
    :run="run"
    :meta="meta"
    :running="task.status === 'running'"
    :kind="task.kind"
    @keydown.esc="!zenMode && emit('back')"
  >
    <template #leading>
      <UiButton
        v-if="embedded"
        shape="icon"
        size="sm"
        title="Вернуться в чат (Esc)"
        aria-label="Вернуться в чат"
        @click="emit('back')"
      >
        <ProjectorIcon name="arrow-left" aria-hidden="true" />
      </UiButton>
    </template>
    <template #tools>
      <slot name="tools" />
    </template>
    <template #actions>
      <UiButton
        v-if="task.kind === 'agent'"
        shape="icon"
        size="sm"
        :active="lens.state.open"
        :aria-pressed="lens.state.open"
        :title="lens.state.open ? 'Скрыть Lens' : 'Lens: чем занимается сабагент'"
        :aria-label="lens.state.open ? 'Скрыть Lens' : 'Показать Lens'"
        @click="toggleLens"
      >
        <ProjectorIcon name="scan-eye" aria-hidden="true" />
      </UiButton>
      <UiButton
        v-if="embedded"
        shape="icon"
        size="sm"
        title="Открыть в новой вкладке"
        aria-label="Открыть в новой вкладке"
        @click="emit('tab')"
      >
        <ProjectorIcon name="square-arrow-out-up-right" aria-hidden="true" />
      </UiButton>
    </template>
    <div v-if="lens.state.open && !zenMode" class="task-lens">
      <AgentLensPanel :lens="lens" />
    </div>
    <div v-if="turns.length" class="body conversation" role="log" aria-label="Чат сабагента">
      <AgentTurn
        v-for="(turn, index) in turns"
        :key="turn.id"
        :turn="turn"
        :flags="{
          busy: task.status === 'running',
          last: index === turns.length - 1,
          copied: false,
          readonly: true,
        }"
      />
    </div>
    <div v-else class="body">
      <p v-if="loadError" class="note">{{ loadError }}</p>
      <template v-if="assignment">
        <div class="label">{{ task.kind === "shell" ? "Команда" : "Задание" }}</div>
        <AgentCodeBlock :text="assignment" />
      </template>
      <template v-if="detail.calls.length">
        <div class="label">Вызовы: {{ detail.calls.length }}</div>
        <AgentToolCall v-for="call in detail.calls" :key="call.id" :tool="call" />
      </template>
      <template v-else-if="task.log?.length">
        <div class="label">Ход работы</div>
        <ol class="log">
          <li v-for="(line, index) in task.log" :key="index">{{ line }}</li>
        </ol>
      </template>
      <UiLoader v-else-if="task.status === 'running'" class="note"
        >Агент работает, подробностей пока нет</UiLoader
      >
      <template v-if="outcome">
        <div class="label">Итог</div>
        <AgentCodeBlock :text="outcome" />
      </template>
      <p v-else-if="task.status !== 'running'" class="note">Агент не сообщил итог</p>
    </div>
  </AgentTaskFrame>
</template>

<style scoped>
svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.task-lens {
  padding: var(--sp-1) var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.body {
  display: grid;
  /* A scrollable result block must keep its content height instead of collapsing into a strip. */
  grid-auto-rows: max-content;
  align-content: start;
  gap: var(--sp-1);
  width: min(100%, var(--chat-width, 680px));
  margin: 0 auto;
  padding: var(--sp-3);
  overflow: auto;
  box-sizing: border-box;
  flex: 1;
}
.label {
  margin-top: var(--sp-2);
  color: var(--faint);
}
.log {
  display: grid;
  gap: 2px;
  margin: 0;
  padding-left: var(--sp-4);
  color: var(--muted);
}
.log li:last-child {
  color: var(--text);
}
.note {
  margin: 0;
  color: var(--faint);
}
</style>
