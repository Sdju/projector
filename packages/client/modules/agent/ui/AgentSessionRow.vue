<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { computed } from "vue";
import type { HistoryEntry } from "../model/session-history.ts";

const props = defineProps<{
  session: HistoryEntry;
  depth: number;
  active?: string;
  editable?: boolean;
  deletable?: boolean;
  renaming: boolean;
  confirming: boolean;
}>();
const draft = defineModel<string>("draft", { required: true });
const emit = defineEmits<{
  pick: [];
  pin: [];
  startRename: [event: MouseEvent];
  finishRename: [save: boolean, restoreFocus?: boolean];
  remove: [];
  cancelConfirm: [];
}>();

const relative = new Intl.RelativeTimeFormat("ru", { numeric: "auto" });
function age(value?: string): string {
  const time = value ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) return "";
  const minutes = Math.round((time - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}
const title = computed(() => {
  const session = props.session;
  if (!session.parent) return session.title;
  return `${session.title} · ветка субагента${session.agent ? ` (${session.agent})` : ""}`;
});
</script>

<template>
  <UiInline class="row" :gap="0.5" justify="normal">
    <UiControl
      v-if="renaming"
      v-model="draft"
      class="rename"
      aria-label="Название чата"
      @keydown.enter.prevent="emit('finishRename', true, true)"
      @keydown.esc.stop.prevent="emit('finishRename', false, true)"
      @blur="emit('finishRename', true)"
    />
    <button
      v-else
      type="button"
      role="menuitem"
      class="item"
      :class="{ active: session.id === active, branch: depth > 0 }"
      :style="depth ? { paddingLeft: `${10 + depth * 14}px` } : undefined"
      :title="title"
      @click="emit('pick')"
    >
      <ProjectorIcon
        name="git-branch"
        v-if="session.parent"
        class="branch-mark"
        aria-hidden="true"
      />
      <ProjectorIcon name="pin" v-if="session.pinned" class="pinned" aria-hidden="true" />
      <span class="title u-truncate">{{ session.title }}</span>
      <span v-if="session.agent" class="branch-agent">{{ session.agent }}</span>
      <span class="age">{{ age(session.updatedAt) }}</span>
    </button>
    <UiInline
      as="span"
      v-if="!renaming && (session.native ? editable || deletable : Boolean(session.chat))"
      class="row-actions"
      :gap="0.5"
      align="normal"
      justify="normal"
    >
      <button
        v-if="editable && session.native"
        type="button"
        class="mini"
        :title="session.pinned ? 'Открепить' : 'Закрепить сверху'"
        :aria-label="session.pinned ? 'Открепить чат' : 'Закрепить чат'"
        @click="emit('pin')"
      >
        <ProjectorIcon name="pin" aria-hidden="true" />
      </button>
      <button
        v-if="editable && session.native"
        type="button"
        class="mini"
        title="Переименовать"
        aria-label="Переименовать чат"
        @click="emit('startRename', $event)"
      >
        <ProjectorIcon name="pencil" aria-hidden="true" />
      </button>
      <button
        v-if="session.native ? deletable : true"
        type="button"
        class="mini"
        :class="{ danger: confirming }"
        :title="confirming ? 'Нажмите ещё раз, чтобы удалить навсегда' : 'Удалить'"
        :aria-label="confirming ? 'Подтвердить удаление' : 'Удалить чат'"
        @click="emit('remove')"
        @blur="emit('cancelConfirm')"
      >
        <ProjectorIcon name="trash-2" aria-hidden="true" />
      </button>
    </UiInline>
  </UiInline>
</template>

<style scoped>
.item {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 7px 10px;
  border-radius: var(--r-md, 6px);
  background: none;
  color: var(--text-2);
  font-size: var(--fs-xs);
  text-align: left;
  cursor: pointer;
}
.item:hover,
.item:focus-visible {
  background: var(--bg-4);
  color: var(--text);
}
.item.active {
  color: var(--text);
  font-weight: 600;
}
.rename {
  flex: 1;
  margin: 2px;
  padding: 5px 8px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-md, 6px);
  background: var(--bg);
  color: var(--text);
  font-size: var(--fs-xs);
}
.row .item {
  flex: 1;
  min-width: 0;
}
.row-actions {
  display: none;
}
.row:hover .row-actions,
.row:focus-within .row-actions {
  display: flex;
}
.mini {
  display: flex;
  padding: 4px;
  border-radius: var(--r-md, 6px);
  color: var(--muted);
}
.mini:hover {
  background: var(--bg-4);
  color: var(--text);
}
.mini.danger {
  background: var(--bg-4);
  color: var(--err);
}
.mini svg,
.pinned,
.branch-mark {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.pinned {
  color: var(--muted);
  align-self: center;
}
.branch-mark {
  color: var(--faint);
  align-self: center;
}
.item.branch {
  color: var(--muted);
}
.branch-agent {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: var(--r-full);
  background: var(--bg-4);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.title {
  min-width: 0;
}
.age {
  flex-shrink: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
</style>
