<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiControl, { type UiControlHandle } from "../../../../../common/ui/UiControl.vue";
import UiLoader from "../../../../../common/ui/UiLoader.vue";
import UiMessage from "../../../../../common/ui/UiMessage.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import type { GitBranch } from "@ai-projector/core/modules/workspace/index.ts";
import { type useCommandScope } from "../../../../../common/utilities/commands.ts";
import { relativeTime } from "../../../../../common/utilities/commit-format.ts";
import { branchSyncText } from "../lib/branch-bar.ts";

const props = defineProps<{
  loading: boolean;
  error: string;
  visible: Array<{ label: string; rows: GitBranch[] }>;
  createCandidate: string;
  hasBranches: boolean;
  busy: boolean;
  commands: ReturnType<typeof useCommandScope>;
}>();
const emit = defineEmits<{
  close: [];
  context: [event: MouseEvent | KeyboardEvent, name: string];
  target: [name: string];
}>();
const filter = defineModel<string>("filter", { default: "" });
const searchInput = ref<UiControlHandle>();
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 60_000);
onBeforeUnmount(() => clearInterval(clock));
onMounted(async () => {
  await nextTick();
  searchInput.value?.focus();
});

async function createFromFilter() {
  const name = props.createCandidate;
  if (!name) return;
  await props.commands.run("ide.git.branch.create", { name });
  emit("close");
}
</script>

<template>
  <div class="picker">
    <div class="picker-head">
      <UiControl
        ref="searchInput"
        grow
        appearance="inset"
        v-model="filter"
        type="search"
        placeholder="Найти или создать ветку"
        aria-label="Найти ветку"
        @keydown.stop
        @keydown.escape="emit('close')"
      />
      <UiButton
        shape="icon"
        size="sm"
        title="Новая ветка"
        aria-label="Новая ветка"
        :disabled="busy"
        data-command="ide.git.branch.create"
        @click="commands.run('ide.git.branch.create')"
      >
        <ProjectorIcon name="plus" aria-hidden="true" />
      </UiButton>
    </div>
    <button
      v-if="createCandidate"
      class="row create-row"
      :disabled="busy"
      data-command="ide.git.branch.create"
      @click="createFromFilter"
    >
      <ProjectorIcon name="plus" class="mark" aria-hidden="true" />
      <span class="label u-truncate">Создать ветку «{{ createCandidate }}»</span>
    </button>
    <UiLoader v-if="loading && !hasBranches" class="note">загрузка…</UiLoader>
    <UiMessage
      v-else-if="!visible.length && !createCandidate && !error"
      class="note"
      tone="muted"
      size="xs"
      flush
      >Веток нет.</UiMessage
    >
    <template v-for="group in visible" :key="group.label">
      <h4>{{ group.label }}</h4>
      <ul>
        <li v-for="branch in group.rows" :key="branch.name">
          <button
            class="row"
            :class="{ current: branch.current }"
            :disabled="busy"
            :title="`${branch.name}\n${branch.subject}\n${branch.hash}${branch.upstream ? `\nupstream: ${branch.upstream}${branch.gone ? ' (удалён)' : ''}` : ''}`"
            @click="commands.run('ide.git.branch.checkout', { name: branch.name })"
            @focus="emit('target', branch.name)"
            @contextmenu="emit('context', $event, branch.name)"
            @keydown.shift.f10.prevent="emit('context', $event, branch.name)"
          >
            <ProjectorIcon
              name="check"
              v-if="branch.current"
              class="mark"
              aria-label="Текущая ветка"
            />
            <span v-else class="mark" />
            <span class="label u-truncate">{{ branch.name }}</span>
            <span v-if="branch.gone" class="gone" title="Upstream удалён">upstream удалён</span>
            <span v-if="branchSyncText(branch)" class="sync">{{ branchSyncText(branch) }}</span>
            <span class="when">{{ relativeTime(branch.date, now) }}</span>
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.picker {
  padding-bottom: var(--sp-2);
  border-top: 1px solid var(--line);
  max-height: 320px;
  overflow: auto;
}
.picker-head {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-2) var(--sp-1) var(--sp-3);
}
.create-row {
  color: var(--accent);
}
h4 {
  margin: 6px var(--sp-3) 2px;
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
  color: var(--faint);
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px var(--sp-3);
  text-align: left;
  font-size: var(--fs-xs);
  color: var(--muted);
}
.row:hover:not(:disabled) {
  background: var(--hover);
  color: var(--text);
}
.row.current {
  color: var(--text);
}
.mark {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--run);
}
.label {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
}
.gone {
  flex-shrink: 0;
  font-size: var(--fs-2xs);
  color: var(--err);
}
.when {
  flex-shrink: 0;
  font-size: var(--fs-2xs);
  color: var(--faint);
}
.note {
  padding: 0 var(--sp-3) 4px;
}
.sync {
  flex-shrink: 0;
  font: var(--fs-2xs) var(--mono);
  color: var(--warn);
}
</style>
