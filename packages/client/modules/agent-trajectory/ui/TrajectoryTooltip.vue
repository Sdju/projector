<script setup lang="ts">
import type { StyleValue } from "vue";
import { formatClock, formatDuration, kindLabel, statusLabel } from "../model/labels.ts";
import type { TrajectorySpan } from "../model/timeline.ts";

defineProps<{
  span: TrajectorySpan;
  style?: StyleValue;
}>();
</script>

<template>
  <div v-if="style" class="tooltip" :style="style" role="tooltip">
    <div class="tooltip-head">
      <span class="tooltip-kind" :data-kind="span.record.kind">
        {{ kindLabel(span.record.kind) }}
      </span>
      <strong class="tooltip-title">{{ span.record.title }}</strong>
    </div>
    <div class="tooltip-meta">
      <span v-if="span.record.durationMs !== undefined">
        {{ formatDuration(span.record.durationMs) }}
      </span>
      <span v-if="span.record.timing?.ttftMs !== undefined">
        TTFT {{ formatDuration(span.record.timing.ttftMs) }}
      </span>
      <span v-if="span.record.startedAt !== undefined">
        {{ formatClock(span.record.startedAt) }}
      </span>
      <span
        v-if="span.record.status && span.record.status !== 'done'"
        :data-status="span.record.status"
      >
        {{ statusLabel(span.record.status) }}
      </span>
    </div>
    <p v-if="span.record.text && span.record.text !== span.record.title">
      {{ span.record.text }}
    </p>
  </div>
</template>

<style scoped>
.tooltip {
  position: absolute;
  top: 6px;
  z-index: 5;
  max-width: min(260px, 75%);
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--popup-surface-tint, var(--bg));
  backdrop-filter: var(--popup-surface-filter, none);
  box-shadow: var(--shadow-popover, 0 4px 12px rgb(0 0 0 / 0.2));
  color: var(--text);
  font-size: var(--fs-2xs);
  pointer-events: none;
}
.tooltip-head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.tooltip-kind {
  flex: none;
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bg-3);
  color: var(--muted);
  font-size: 9px;
}
.tooltip-kind[data-kind="assistant"] {
  color: var(--info);
}
.tooltip-kind[data-kind="tool"],
.tooltip-kind[data-kind="subtool"],
.tooltip-kind[data-kind="task"] {
  color: var(--warn);
}
.tooltip-title {
  overflow: hidden;
  font-size: var(--fs-2xs);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tooltip-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
  color: var(--faint);
  font: 10px var(--mono);
  font-variant-numeric: tabular-nums;
}
.tooltip-meta [data-status="error"] {
  color: var(--err);
}
.tooltip p {
  margin: 3px 0 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.3;
}
</style>
