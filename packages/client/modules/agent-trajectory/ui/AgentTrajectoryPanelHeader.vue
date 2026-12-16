<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed } from "vue";
import { formatCost, formatTokens } from "../model/labels.ts";
import type { TrajectoryScale } from "../model/timeline.ts";
import type { TrajectoryData } from "../model/types.ts";

const props = defineProps<{
  data: TrajectoryData;
  title: string;
  subtitle?: string;
  scale: TrajectoryScale;
  durationAvailable: boolean;
}>();
const emit = defineEmits<{ scale: [scale: TrajectoryScale] }>();

const available = computed(() => [
  { label: "ходы", on: props.data.counts.turns > 0 },
  { label: "инструменты", on: props.data.capabilities.tools },
  { label: "задачи", on: props.data.capabilities.tasks },
  { label: "usage", on: props.data.capabilities.usage },
  { label: "контекст", on: props.data.capabilities.context },
  { label: "сжатие", on: props.data.capabilities.compaction },
]);
const missing = computed(() =>
  [
    props.data.capabilities.steps ? "" : "шаги модели",
    props.data.capabilities.ttft ? "" : "TTFT",
  ].filter(Boolean),
);
const tokens = computed(() => {
  const usage = props.data.usage;
  const total = (usage.input ?? 0) + (usage.output ?? 0);
  return total > 0 ? `${formatTokens(total)} ток.` : "";
});
const cost = computed(() =>
  props.data.usage.cost === undefined ? "" : `цена ${formatCost(props.data.usage.cost)}`,
);
</script>

<template>
  <header class="head">
    <div class="heading">
      <ProjectorIcon name="list-tree" class="heading-icon" aria-hidden="true" />
      <div class="heading-text">
        <h2>{{ title }}</h2>
        <p v-if="subtitle ?? data.notice">{{ subtitle ?? data.notice }}</p>
      </div>
    </div>
    <div class="controls">
      <div class="scale" role="group" aria-label="Шкала обзора">
        <button
          type="button"
          :aria-pressed="scale === 'sequence'"
          @click="emit('scale', 'sequence')"
        >
          Порядок
        </button>
        <button
          type="button"
          :aria-pressed="scale === 'duration'"
          :disabled="!durationAvailable"
          :title="
            durationAvailable
              ? 'Раскладывать по записанному времени'
              : 'В истории нет времён для этой шкалы'
          "
          @click="emit('scale', 'duration')"
        >
          Длительность
        </button>
      </div>
    </div>
  </header>

  <div class="stats">
    <span v-for="item in available" :key="item.label" class="cap" :data-on="item.on">
      {{ item.label }}
    </span>
    <span v-if="missing.length" class="missing">нет данных: {{ missing.join(" · ") }}</span>
    <span class="numbers">
      {{ data.counts.turns }} ход. · {{ data.counts.records }} записей
      <template v-if="data.counts.tools"> · {{ data.counts.tools }} вызовов</template>
      <template v-if="tokens"> · {{ tokens }}</template>
      <template v-if="cost"> · {{ cost }}</template>
      <template v-if="data.counts.errors"> · ошибок {{ data.counts.errors }}</template>
    </span>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px 6px;
}
.heading {
  display: flex;
  min-width: 0;
  gap: 9px;
}
.heading-icon {
  width: 17px;
  height: 17px;
  margin-top: 2px;
  flex: none;
  color: var(--info);
}
.heading-text {
  min-width: 0;
}
h2 {
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 650;
}
.heading-text p {
  margin: 2px 0 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.35;
}
.controls {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}
.scale {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-2);
}
.scale button {
  padding: 3px 7px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  cursor: pointer;
}
.scale button:hover:not(:disabled) {
  color: var(--text);
}
.scale button[aria-pressed="true"] {
  background: var(--hover);
  color: var(--text);
}
.scale button:disabled {
  cursor: default;
  opacity: 0.4;
}
.stats {
  display: flex;
  flex: none;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  padding: 0 12px 8px;
}
.cap {
  padding: 1px 5px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  color: var(--faint);
  font-size: 10px;
}
.cap[data-on="true"] {
  border-color: color-mix(in srgb, var(--info) 45%, var(--line));
  color: var(--info);
}
.missing {
  color: var(--faint);
  font-size: 10px;
}
.numbers {
  margin-left: auto;
  color: var(--faint);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}
@container (max-width: 560px) {
  .head {
    flex-direction: column;
    align-items: stretch;
  }
  .controls {
    justify-content: flex-end;
  }
  .numbers {
    width: 100%;
    margin-left: 0;
    white-space: normal;
  }
}
@container (max-width: 420px) {
  .heading-text p {
    display: none;
  }
  .numbers {
    display: none;
  }
  .stats {
    padding-bottom: 4px;
  }
}
</style>
