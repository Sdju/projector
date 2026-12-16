<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import type { InboxGroup, InboxItem } from "../model/inbox.ts";
import { isItemAttention, isItemUnread } from "../model/inbox.ts";
import AgentInboxRow from "./AgentInboxRow.vue";

defineProps<{
  group: InboxGroup;
  busyKey: string;
  hrefOf: (item: InboxItem) => string | undefined;
  canAcknowledge: (item: InboxItem) => boolean;
}>();
const emit = defineEmits<{
  open: [event: MouseEvent, item: InboxItem];
  stop: [item: InboxItem];
  read: [item: InboxItem];
  answered: [];
}>();

const shown = (group: InboxGroup) =>
  group.items.filter(
    (item) => item.category === "working" || isItemAttention(item) || isItemUnread(item),
  );
const completed = (group: InboxGroup) =>
  group.items.filter(
    (item) => item.category !== "working" && !isItemAttention(item) && !isItemUnread(item),
  );
const badge = (group: InboxGroup) =>
  group.items.filter((item) => isItemAttention(item) || isItemUnread(item)).length;
</script>

<template>
  <section class="group">
    <header class="group-head">
      <span class="project">{{ group.projectName }}</span>
      <span v-if="group.sourceName && group.sourceName !== 'Это устройство'" class="source">{{
        group.sourceName
      }}</span>
      <span v-if="badge(group)" class="group-alert">{{ badge(group) }}</span>
    </header>
    <AgentInboxRow
      v-for="item in shown(group)"
      :key="item.key"
      :item="item"
      :href="hrefOf(item)"
      :busy="busyKey === item.key"
      :unread="isItemUnread(item)"
      :acknowledgeable="canAcknowledge(item)"
      @open="(event) => emit('open', event, item)"
      @stop="emit('stop', item)"
      @read="emit('read', item)"
      @answered="emit('answered')"
    />
    <details v-if="completed(group).length" class="done">
      <summary>
        <ProjectorIcon name="chevron-right" class="chevron" aria-hidden="true" />
        Прочитанные за сутки
        <span class="count">{{ completed(group).length }}</span>
      </summary>
      <AgentInboxRow
        v-for="item in completed(group)"
        :key="item.key"
        :item="item"
        :href="hrefOf(item)"
        :busy="busyKey === item.key"
        @open="(event) => emit('open', event, item)"
        @stop="emit('stop', item)"
        @answered="emit('answered')"
      />
    </details>
  </section>
</template>

<style scoped>
.group {
  display: grid;
  min-width: 0;
  margin-top: var(--sp-2);
}
.group-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
}
.project {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.source {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--fs-2xs);
  font-weight: 400;
}
.group-alert,
.count {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.done summary {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-3);
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: var(--fs-2xs);
  cursor: pointer;
  list-style: none;
}
.done summary::-webkit-details-marker {
  display: none;
}
.done summary:hover {
  color: var(--text);
}
.chevron {
  flex-shrink: 0;
  transition: transform var(--t-fast);
}
.done[open] .chevron {
  transform: rotate(90deg);
}
</style>
