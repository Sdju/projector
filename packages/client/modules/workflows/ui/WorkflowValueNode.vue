<script setup lang="ts">
import { computed } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { workflowValueSummary } from "../model/presentation.ts";

const props = withDefaults(
  defineProps<{
    value: unknown;
    name?: string;
    depth?: number;
  }>(),
  { depth: 0 },
);

const isContainer = computed(() => props.value !== null && typeof props.value === "object");
const entries = computed(() => {
  if (Array.isArray(props.value)) {
    return props.value.map((value, index) => ({ name: String(index), value }));
  }
  if (isContainer.value) {
    return Object.entries(props.value as Record<string, unknown>).map(([name, value]) => ({
      name,
      value,
    }));
  }
  return [];
});
</script>

<template>
  <details v-if="isContainer" class="wf-value-container" :open="depth === 0">
    <summary>
      <ProjectorIcon name="chevron-right" />
      <span v-if="name !== undefined" class="wf-value-key">{{ name }}</span>
      <span class="wf-value-type">{{ workflowValueSummary(value) }}</span>
    </summary>
    <div class="wf-value-children">
      <WorkflowValueNode
        v-for="entry in entries"
        :key="entry.name"
        :name="entry.name"
        :value="entry.value"
        :depth="depth + 1"
      />
      <span v-if="!entries.length" class="wf-value-empty">пусто</span>
    </div>
  </details>

  <div v-else class="wf-value-primitive" :class="`is-${typeof value}`">
    <span v-if="name !== undefined" class="wf-value-key">{{ name }}</span>
    <span v-if="value === null" class="wf-value-null">null</span>
    <span v-else-if="typeof value === 'boolean'" class="wf-value-boolean">
      {{ value ? "true" : "false" }}
    </span>
    <span v-else-if="typeof value === 'number'" class="wf-value-number">{{ value }}</span>
    <span v-else-if="typeof value === 'undefined'" class="wf-value-null">undefined</span>
    <div v-else class="wf-value-string">{{ value === "" ? '""' : String(value) }}</div>
  </div>
</template>

<style scoped>
.wf-value-container,
.wf-value-primitive {
  min-width: 0;
  font-size: var(--fs-xs);
}

.wf-value-container > summary {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-height: var(--control-h-sm);
  cursor: pointer;
  list-style: none;
  border-radius: var(--r-sm);
}

.wf-value-container > summary::-webkit-details-marker {
  display: none;
}

.wf-value-container > summary:hover {
  background: var(--hover);
}

.wf-value-container > summary > svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted);
  transition: transform var(--t-fast);
}

.wf-value-container[open] > summary > svg {
  transform: rotate(90deg);
}

.wf-value-key {
  flex-shrink: 0;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-2);
  font-family: var(--mono);
}

.wf-value-type {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-value-children {
  display: grid;
  gap: var(--sp-1);
  margin: var(--sp-1) 0 var(--sp-2) 7px;
  padding-left: var(--sp-3);
  border-left: 1px solid var(--line);
}

.wf-value-primitive {
  display: grid;
  grid-template-columns: minmax(80px, auto) minmax(0, 1fr);
  gap: var(--sp-3);
  align-items: start;
  padding: var(--sp-1) 0;
}

.wf-value-primitive .wf-value-key {
  max-width: 100%;
  padding-top: 2px;
}

.wf-value-string {
  min-width: 0;
  color: var(--text);
  line-height: var(--lh);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.wf-value-number,
.wf-value-boolean,
.wf-value-null {
  font-family: var(--mono);
}

.wf-value-number {
  color: var(--syntax-number);
}

.wf-value-boolean {
  color: var(--syntax-function);
}

.wf-value-null,
.wf-value-empty {
  color: var(--muted);
  font-style: italic;
}

@media (max-width: 600px) {
  .wf-value-primitive {
    grid-template-columns: 1fr;
    gap: var(--sp-1);
  }

  .wf-value-primitive .wf-value-key {
    max-width: 100%;
  }
}
</style>
