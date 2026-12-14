<script setup lang="ts">
import UiInline from "../../../common/ui/UiInline.vue";
import { computed, useId } from "vue";
import UsageMeter from "./UsageMeter.vue";
import type { UsagePaceTone } from "./usage-pace.ts";
import type { UsageWindowView } from "./usage-windows.ts";

const props = defineProps<{
  title: string;
  tooltip: string;
  remaining: number | null;
  tone: UsagePaceTone | null;
  meterLabel: string;
  rows: readonly UsageWindowView[];
  prefix?: string;
  /** Replaces the percent label for values that are not a share of a limit, e.g. a balance. */
  valueText?: string;
  compact?: boolean;
  interactive?: boolean;
  forced?: boolean;
}>();
const emit = defineEmits<{ cycle: [] }>();
const tooltipId = useId();

/** Windows with the same `group` share a heading: one quota family is not mixed with another. */
const groups = computed(() => {
  const result: { name: string | null; rows: UsageWindowView[] }[] = [];
  for (const row of props.rows) {
    const name = row.group || null;
    const existing = result.find((group) => group.name === name);
    if (existing) existing.rows.push(row);
    else result.push({ name, rows: [row] });
  }
  return result;
});
</script>

<template>
  <UiInline
    :as="interactive ? 'button' : 'span'"
    inline
    :gap="1.5"
    justify="normal"
    :type="interactive ? 'button' : undefined"
    :tabindex="interactive ? undefined : 0"
    class="usage-indicator"
    :class="[tone ? `tone-${tone}` : undefined, { interactive }]"
    :aria-label="tooltip"
    :aria-describedby="tooltipId"
    @click="interactive && emit('cycle')"
  >
    <span class="usage-icon" aria-hidden="true"><slot name="icon" /></span>
    <UsageMeter
      :remaining="remaining"
      :prefix="prefix"
      :value-text="valueText"
      :compact="compact"
      :tone="tone"
      :forced="forced"
      :aria-label="meterLabel"
    />
    <span :id="tooltipId" class="quota-tooltip" role="tooltip">
      <template v-if="rows.length">
        <span class="tooltip-heading">{{ title }} · остаток</span>
        <template v-for="group in groups" :key="group.name ?? 'windows'">
          <span v-if="group.name" class="quota-group">{{ group.name }}</span>
          <span v-for="row in group.rows" :key="row.name" class="quota-row">
            <span class="quota-name">{{ row.label }}</span>
            <UsageMeter
              :remaining="row.remaining"
              :countdown="row.countdown"
              :exhausted="row.limited"
              :ticks="row.ticks"
              :tone="row.tone"
              :forced="row.forced"
            />
          </span>
        </template>
        <span v-if="interactive" class="tooltip-hint">Клик — другой лимит</span>
      </template>
      <template v-else>{{ tooltip }}</template>
    </span>
  </UiInline>
</template>

<style scoped>
.usage-indicator {
  position: relative;
  flex-shrink: 0;
  outline-offset: 2px;
}
.interactive {
  min-height: 24px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.tone-spare {
  color: var(--info);
}
.tone-normal {
  color: var(--muted);
}
.tone-hot {
  color: var(--warn);
}
.tone-over {
  color: var(--err);
}
.usage-icon {
  display: inline-flex;
}
.usage-icon :deep(svg) {
  width: 13px;
  height: 13px;
}
.tooltip-heading {
  display: block;
  margin-bottom: 5px;
}
.quota-group {
  display: block;
  margin: 7px 0 3px;
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.tooltip-heading + .quota-group {
  margin-top: 5px;
}
.quota-row {
  display: grid;
  grid-template-columns: minmax(28px, max-content) 172px;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.quota-name {
  white-space: nowrap;
}
.quota-row:last-child {
  margin-bottom: 0;
}
.tooltip-hint {
  display: block;
  margin-top: 5px;
  color: var(--muted);
}
.quota-tooltip {
  position: absolute;
  z-index: 30;
  right: 0;
  bottom: calc(100% + 7px);
  padding: 7px 9px;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  text-align: left;
  white-space: pre-line;
  overflow-wrap: anywhere;
  width: max-content;
  max-width: min(340px, 80vw);
  box-shadow: 0 3px 12px #0002;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.usage-indicator:hover .quota-tooltip,
.usage-indicator:focus-visible .quota-tooltip {
  opacity: 1;
  visibility: visible;
}
</style>
