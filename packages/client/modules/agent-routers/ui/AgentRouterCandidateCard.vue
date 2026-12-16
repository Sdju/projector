<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { computed } from "vue";
import type { AgentRouterCandidate } from "@ai-projector/core/modules/agent-router/index.ts";
import { usesRoutingTelemetry } from "../../agents-integration/catalog/index.ts";
import type { RouterControl } from "../model/routers.ts";
import {
  candidateModelValue as modelValueOf,
  extraControlsFor,
  modelControlFor,
} from "../model/router-controls.ts";

const props = defineProps<{
  candidate: AgentRouterCandidate;
  index: number;
  total: number;
  agents: ReadonlyArray<{ backend: string; title: string }>;
  controls?: RouterControl[];
  chosen: boolean;
  reason: string;
  busy: boolean;
}>();
const emit = defineEmits<{
  move: [offset: -1 | 1];
  remove: [];
  changeBackend: [backend: string];
  changeModel: [value: string];
  changeExtra: [key: string, value: string];
}>();

const modelControl = computed(() => modelControlFor(props.candidate.backend, props.controls));
const extras = computed(() => extraControlsFor(props.candidate.backend, props.controls));
const modelValue = computed(() => modelValueOf(props.candidate, props.controls));
const telemetry = computed(() => usesRoutingTelemetry(props.candidate.backend));
const backendTitle = computed(
  () =>
    props.agents.find((agent) => agent.backend === props.candidate.backend)?.title ??
    props.candidate.backend,
);
</script>

<template>
  <div class="sub-card" :data-candidate-id="candidate.id">
    <div class="sub-head">
      <strong>{{ index + 1 }}. {{ backendTitle }}</strong>
      <UiBadge :class="{ reserved: !chosen }">Выбран сейчас</UiBadge>
      <UiInline :gap="1">
        <UiButton
          shape="icon"
          size="sm"
          title="Выше"
          :disabled="busy || index === 0"
          @click="emit('move', -1)"
        >
          <ProjectorIcon name="arrow-up" class="ico" aria-hidden="true" />
        </UiButton>
        <UiButton
          shape="icon"
          size="sm"
          title="Ниже"
          :disabled="busy || index === total - 1"
          @click="emit('move', 1)"
        >
          <ProjectorIcon name="arrow-down" class="ico" aria-hidden="true" />
        </UiButton>
        <UiButton
          shape="icon"
          size="sm"
          tone="danger"
          title="Удалить"
          :disabled="busy || total <= 1"
          @click="emit('remove')"
        >
          <ProjectorIcon name="trash-2" class="ico" aria-hidden="true" />
        </UiButton>
      </UiInline>
    </div>
    <div class="grid-2">
      <UiField v-slot="{ control }" label="Агент">
        <UiControl
          as="select"
          v-bind="control"
          :value="candidate.backend"
          :disabled="busy"
          @change="emit('changeBackend', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
            {{ agent.title }}
          </option>
        </UiControl>
      </UiField>
      <UiField v-slot="{ control }" label="Модель / провайдер">
        <UiControl
          v-if="!controls || modelControl?.options.length"
          as="select"
          v-bind="control"
          :value="modelValue"
          :disabled="busy || !controls"
          @change="emit('changeModel', ($event.target as HTMLSelectElement).value)"
        >
          <option v-if="!controls" :value="modelValue">
            {{ modelValue || "Загрузка…" }}
          </option>
          <option v-else value="">По умолчанию агента</option>
          <option v-for="opt in modelControl?.options ?? []" :key="opt.value" :value="opt.value">
            {{ opt.name }}
          </option>
        </UiControl>
        <UiControl
          v-else
          v-bind="control"
          :value="modelValue"
          :disabled="busy"
          :placeholder="telemetry ? 'provider:model' : 'ID модели или по умолчанию'"
          @input="emit('changeModel', ($event.target as HTMLInputElement).value)"
        />
      </UiField>
    </div>
    <details :key="candidate.backend" class="extra" :class="{ reserved: !extras.length }">
      <summary>Параметры агента</summary>
      <div class="grid-2">
        <UiField
          v-for="extra in extras"
          :key="extra.id"
          v-slot="{ control }"
          :label="extra.name || extra.id"
        >
          <UiControl
            as="select"
            v-bind="control"
            :disabled="busy"
            :value="candidate.selection?.[extra.id] ?? ''"
            @change="emit('changeExtra', extra.id, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">По умолчанию агента</option>
            <option v-for="opt in extra.options" :key="opt.value" :value="opt.value">
              {{ opt.name }}
            </option>
          </UiControl>
        </UiField>
      </div>
    </details>
    <UiHint class="reason" :title="reason">{{ reason }}</UiHint>
  </div>
</template>

<style scoped>
.sub-card {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.reserved {
  visibility: hidden;
}
.reason {
  min-width: 0;
  min-height: 1lh;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}
.extra summary {
  cursor: pointer;
  font-size: var(--fs-xs);
  color: var(--text-muted);
}
.extra[open] summary {
  margin-bottom: var(--sp-2);
}
.sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.sub-head strong {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--fs-xs);
  color: var(--text);
}
.grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-3);
  align-items: start;
}
.ico {
  width: 13px;
  height: 13px;
}
@container (max-width: 480px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
@container (max-width: 340px) {
  .sub-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .sub-head > :last-child {
    grid-column: 2;
    grid-row: 1/3;
  }
  .sub-head > :nth-child(2) {
    justify-self: start;
  }
}
@media (max-width: 640px) {
  .grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
