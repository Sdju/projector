<script setup lang="ts">
import UiActionRow from "../../common/ui/UiActionRow.vue";
import UiSpinner from "../../common/ui/UiSpinner.vue";
import { launcherStatusTone } from "./status-tone.ts";
import UiStatusDot from "../../common/ui/UiStatusDot.vue";
import { useRouter } from "vue-router";
import type {
  LaunchAction,
  LaunchDetail,
  LaunchItem,
} from "@ai-projector/core/modules/launcher/index.ts";

const props = defineProps<{
  item: LaunchItem;
  actions: LaunchAction[];
  info?: LaunchDetail["info"];
  failure?: LaunchDetail["failure"];
  loading: boolean;
}>();
const index = defineModel<number>("index", { required: true });
const emit = defineEmits<{ launch: [action: LaunchAction]; back: [] }>();
const router = useRouter();
function hrefOf(action: LaunchAction) {
  return action.id === "open" && props.item.route
    ? router.resolve(props.item.route).href
    : undefined;
}
function activate(event: MouseEvent, action: LaunchAction) {
  if (
    hrefOf(action) &&
    (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  )
    return;
  event.preventDefault();
  emit("launch", action);
}
</script>

<template>
  <div class="actions-panel" role="listbox" :aria-label="`Действия: ${item.name}`">
    <div class="panel-title">
      <button class="back" type="button" aria-label="Назад к результатам" @click="$emit('back')">
        ←
      </button>
      {{ item.name }}
      <UiSpinner v-if="loading" label="Загрузка" />
    </div>
    <div v-if="info" class="info-card">
      <div class="info-path">{{ info.path }}</div>
      <div class="info-state">
        <UiStatusDot
          class="status-dot"
          :size="8"
          inline
          shrink
          :tone="launcherStatusTone(info.state)"
          aria-hidden="true"
        />{{ info.stateLabel }}<template v-if="info.command"> · {{ info.command }}</template
        ><template v-if="info.url"> · {{ info.url }}</template>
      </div>
      <div v-if="info.docker" class="info-docker">{{ info.docker }}</div>
    </div>
    <UiActionRow
      interaction="selection"
      padding="var(--sp-3)"
      justify="between"
      v-for="(action, position) in actions"
      :key="`${action.id}:${action.arg ?? ''}`"
      :href="hrefOf(action)"
      role="option"
      class="result"
      :class="{ selected: position === index }"
      :aria-selected="position === index"
      tabindex="-1"
      @mousemove="index = position"
      @click="activate($event, action)"
    >
      <span class="name">{{ action.title }}</span>
      <span v-if="position === index" class="enter" aria-hidden="true">↵</span>
    </UiActionRow>
    <div v-if="failure" class="failure" role="alert">
      <div class="failure-title">
        «{{ failure.command }}» завершилась с ошибкой<template v-if="failure.exitCode !== null">
          (код {{ failure.exitCode }})</template
        >
      </div>
      <pre v-if="failure.output">{{ failure.output }}</pre>
      <div v-else class="failure-empty">Вывод терминала пуст.</div>
    </div>
  </div>
</template>

<style scoped>
.actions-panel {
  padding: var(--sp-2);
  border-top: 1px solid var(--line);
  min-height: 0;
  overflow-y: auto;
}
.panel-title {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-1) var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
}
.back {
  color: var(--muted);
  min-width: 44px;
  min-height: 44px;
  font-size: var(--fs-lg);
}
.name {
  font-size: var(--fs-md);
}
.enter {
  color: var(--muted);
  white-space: nowrap;
}
.status-dot {
  margin-right: var(--sp-2);
}
.info-card {
  display: grid;
  gap: var(--sp-1);
  margin: 0 var(--sp-2) var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  font-size: var(--fs-xs);
}
.info-path {
  font-family: var(--mono);
  color: var(--muted);
  overflow-wrap: anywhere;
}
.info-docker {
  color: var(--muted);
}
.failure {
  margin: var(--sp-2) var(--sp-2) var(--sp-1);
  padding: var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--err) 45%, var(--line));
  border-radius: var(--r-md);
}
.failure-title {
  color: var(--err);
  font-size: var(--fs-xs);
}
.failure pre {
  max-height: 220px;
  margin: var(--sp-2) 0 0;
  overflow: auto;
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.failure-empty {
  margin-top: var(--sp-2);
  color: var(--muted);
  font-size: var(--fs-xs);
}
@media (max-width: 600px) {
  .enter {
    display: none;
  }
  .result {
    min-height: 48px;
  }
}
</style>
