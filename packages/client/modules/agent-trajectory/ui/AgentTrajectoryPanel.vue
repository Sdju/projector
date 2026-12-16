<script setup lang="ts">
import { computed, ref, watch } from "vue";
import UiEmpty from "../../../common/ui/UiEmpty.vue";
import UiResizeHandle from "../../../common/ui/UiResizeHandle.vue";
import {
  deriveTrajectoryTimeline,
  focusIdsFromTimeline,
  hasTimedRecords,
  type TrajectoryScale,
  type TrajectoryTimeRange,
} from "../model/timeline.ts";
import type { TrajectoryData, TrajectoryRecord, TrajectoryTurn } from "../model/types.ts";
import { useTrajectoryPanelLayout } from "../model/panel-layout.ts";
import TrajectoryInspector from "./TrajectoryInspector.vue";
import TrajectoryLedger from "./TrajectoryLedger.vue";
import TrajectoryOverview from "./TrajectoryOverview.vue";
import AgentTrajectoryPanelHeader from "./AgentTrajectoryPanelHeader.vue";

const props = withDefaults(
  defineProps<{
    /** The whole panel's input; see `model/types.ts`. */
    data: TrajectoryData;
    /** The card title; the kind of ledger is a chat answer by default. */
    title?: string;
    /** A one-line explanation under the title; defaults to `data.notice`. */
    subtitle?: string;
    /** Project folder for relative tool paths. */
    root?: string;
  }>(),
  { title: "Траектория", subtitle: undefined, root: undefined },
);
const selected = defineModel<string | null>("selected", { default: null });
const emit = defineEmits<{ openFile: [path: string] }>();

const panelElement = ref<HTMLElement>();
const bodyElement = ref<HTMLElement>();
const {
  overviewHeight,
  stacked,
  overviewDrag,
  inspectorDrag,
  onOverviewResizeKey,
  onInspectorResizeKey,
  resetOverviewHeight,
  resetInspectorSize,
  inspectorStyle,
} = useTrajectoryPanelLayout({ panelElement, bodyElement });

const scale = ref<TrajectoryScale>("sequence");
const range = ref<TrajectoryTimeRange | null>(null);
const filterByRange = ref(false);
const ledger = ref<InstanceType<typeof TrajectoryLedger>>();

const durationAvailable = computed(() => hasTimedRecords(props.data));
const timeline = computed(() =>
  deriveTrajectoryTimeline(props.data, durationAvailable.value ? scale.value : "sequence"),
);
const focusIds = computed(() => focusIdsFromTimeline(timeline.value, range.value));
const selectedRecord = computed<TrajectoryRecord | undefined>(() =>
  selected.value === null
    ? undefined
    : props.data.records.find((record) => record.id === selected.value),
);
const selectedTurn = computed<TrajectoryTurn | undefined>(() => {
  const record = selectedRecord.value;
  if (!record) return undefined;
  return props.data.turns.find((turn) => turn.number === record.turn) ?? props.data.turns[0];
});

function choose(id: string) {
  selected.value = id;
  if (focusIds.value !== null && !focusIds.value.has(id)) range.value = null;
  ledger.value?.reveal(id);
}

function setScale(next: TrajectoryScale) {
  if (next === "duration" && !durationAvailable.value) return;
  scale.value = next;
  range.value = null;
}

function setRange(next: TrajectoryTimeRange | null) {
  range.value = next;
}

watch(
  () => [props.data.turns[0]?.id, props.data.records.length] as const,
  ([chatId], previous) => {
    if (previous === undefined || chatId !== previous[0]) {
      selected.value = null;
      range.value = null;
      filterByRange.value = false;
      scale.value = "sequence";
      return;
    }
    if (
      selected.value !== null &&
      !props.data.records.some((record) => record.id === selected.value)
    )
      selected.value = null;
    if (scale.value === "duration" && !hasTimedRecords(props.data)) scale.value = "sequence";
  },
);
</script>

<template>
  <section ref="panelElement" class="panel" aria-label="Траектория чата">
    <AgentTrajectoryPanelHeader
      :data="data"
      :title="title"
      :subtitle="subtitle"
      :scale="scale"
      :duration-available="durationAvailable"
      @scale="setScale"
    />

    <template v-if="data.records.length">
      <template v-if="timeline">
        <TrajectoryOverview
          :data="data"
          :model="timeline"
          :scale="scale"
          :range="range"
          :selected-id="selected"
          :focus-ids="focusIds"
          :plot-height="overviewHeight"
          :filter-by-range="filterByRange"
          @select="choose"
          @range="setRange"
          @toggle-filter="filterByRange = !filterByRange"
        />
        <UiResizeHandle
          orientation="horizontal"
          appearance="line"
          class="overview-resize"
          :dragging="overviewDrag.dragging.value"
          aria-label="Высота шкалы таймлайна"
          title="Потяните, чтобы изменить высоту таймлайна (двойной клик — сброс)"
          @pointerdown="overviewDrag.start"
          @keydown="onOverviewResizeKey"
          @dblclick="resetOverviewHeight"
        />
      </template>
      <div
        ref="bodyElement"
        class="body"
        :class="{ inspected: selectedRecord !== undefined, stacked }"
      >
        <TrajectoryLedger
          ref="ledger"
          class="ledger-pane"
          :key="data.turns[0]?.id ?? 'empty'"
          :data="data"
          :selected-id="selected"
          :focus-ids="focusIds"
          :filter-by-range="filterByRange"
          @select="choose"
        />
        <template v-if="selectedRecord && selectedTurn">
          <UiResizeHandle
            :orientation="stacked ? 'horizontal' : 'vertical'"
            appearance="line"
            class="inspector-resize"
            :dragging="inspectorDrag.dragging.value"
            :aria-label="stacked ? 'Высота инспектора записи' : 'Ширина инспектора записи'"
            title="Потяните, чтобы изменить размер инспектора (двойной клик — сброс)"
            @pointerdown="inspectorDrag.start"
            @keydown="onInspectorResizeKey"
            @dblclick="resetInspectorSize"
          />
          <TrajectoryInspector
            class="inspector-pane"
            :style="inspectorStyle"
            :record="selectedRecord"
            :turn="selectedTurn"
            :root="root"
            @close="selected = null"
            @open-file="emit('openFile', $event)"
          />
        </template>
      </div>
    </template>
    <UiEmpty v-else align="start" density="regular">
      Пока нет записей. Откройте файл траектории или передайте документ из агента.
    </UiEmpty>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 320px;
  flex-direction: column;
  background: var(--bg);
  container-type: inline-size;
}
.body {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: row;
  overflow: hidden;
}
.body.stacked {
  flex-direction: column;
}
.ledger-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.inspector-pane {
  flex: none;
}
.body.stacked :deep(.inspector) {
  border-top: 1px solid var(--line);
  border-left: 0;
}
</style>
