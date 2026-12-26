<script setup lang="ts">
import { UiStatusDot } from "../../../../ui/UiStatusDot/index.ts";

defineProps<{
  href?: string;
  read?: boolean;
  tone: "success" | "danger" | "warning" | "muted" | "faint";
  topic: string;
  topicTitle?: string;
  meta: string;
  linkTitle?: string;
  command?: string;
}>();
const emit = defineEmits<{ open: [MouseEvent] }>();
</script>

<template>
  <article class="item" :class="{ read }">
    <component
      :is="href ? 'a' : 'div'"
      class="main"
      :href="href"
      :title="linkTitle"
      :data-command="command"
      @click="emit('open', $event)"
    >
      <span class="head">
        <UiStatusDot :tone="tone" />
        <span class="topic" :title="topicTitle">{{ topic }}</span>
      </span>
      <span class="meta">{{ meta }}</span>
      <slot />
    </component>
    <div v-if="$slots.actions" class="actions">
      <slot name="actions" />
    </div>
    <slot name="footer" />
  </article>
</template>

<style scoped>
.item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  min-width: 0;
  border-top: 1px solid var(--line);
}
.item:hover {
  background: var(--hover);
}
.main {
  --indent: calc(7px + var(--sp-2));
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--text-2);
  text-align: left;
  text-decoration: none;
}
.head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  min-width: 0;
}
.head :deep(.ui-status-dot) {
  align-self: center;
}
.topic {
  min-width: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 500;
  line-height: 1.35;
}
.item.read .topic {
  color: var(--text-2);
  font-weight: 400;
}
.meta {
  padding-left: var(--indent);
  overflow: hidden;
  color: var(--muted);
  font-size: var(--fs-2xs);
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.main :deep(.preview),
.main :deep(.note) {
  padding-left: var(--indent);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.main :deep(.note.warn) {
  color: var(--warn);
  -webkit-line-clamp: unset;
}
.main :deep(.note.err) {
  color: var(--err);
  -webkit-line-clamp: 4;
}
.actions {
  display: flex;
  gap: 2px;
  padding: var(--sp-1) var(--sp-2) 0 0;
}
</style>
