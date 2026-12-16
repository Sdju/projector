<script setup lang="ts">
import { computed } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import {
  providerModelCapabilityTitle,
  providerModelKindTitle,
} from "@ai-projector/core/modules/providers/catalog/index.ts";
import type { ModelPrice } from "../model/types.ts";
import {
  type ModelRow,
  capabilityIcon,
  effectiveContextLabel,
  effectivePriceLabel,
  hasCustomOverrides,
  isFreeModel,
  kindIcon,
} from "../model/model-facts.ts";
import ProviderModelPassport from "./ProviderModelPassport.vue";
import ProviderModelSettings from "./ProviderModelSettings.vue";

const props = defineProps<{
  row: ModelRow;
  expanded?: boolean;
}>();

const emit = defineEmits<{
  toggle: [on: boolean];
  expand: [];
  rename: [alias: string];
  context: [value: string];
  thinking: [on: boolean];
  price: [field: keyof ModelPrice, value: string];
  applyCatalog: [];
}>();

const contextLabel = computed(() => effectiveContextLabel(props.row));
const priceLabel = computed(() =>
  isFreeModel(props.row) ? "бесплатно" : effectivePriceLabel(props.row),
);
const customized = computed(() => hasCustomOverrides(props.row));
const hasAlias = computed(
  () => props.row.on && props.row.alias.trim() !== "" && props.row.alias.trim() !== props.row.id,
);
const nonChatKind = computed(() =>
  props.row.facts && props.row.facts.kind !== "chat" ? props.row.facts.kind : undefined,
);
</script>

<template>
  <div class="model-card" :class="{ on: row.on, expanded }">
    <div class="summary-row" @click="emit('expand')">
      <label class="toggle-cell" @click.stop>
        <UiControl
          type="checkbox"
          :aria-label="`Зарегистрировать ${row.id}`"
          :model-value="row.on"
          @update:model-value="emit('toggle', Boolean($event))"
        />
      </label>

      <div class="identity">
        <span class="model-id" :title="row.info?.description || row.id">{{ row.id }}</span>
        <span v-if="hasAlias" class="model-alias" title="Имя модели для агента и шлюза">
          → {{ row.alias }}
        </span>
        <UiBadge v-if="nonChatKind" tone="info" class="kind-badge">
          <ProjectorIcon :name="kindIcon(nonChatKind)" class="badge-icon" aria-hidden="true" />
          {{ providerModelKindTitle(nonChatKind) }}
        </UiBadge>
        <UiBadge v-if="row.info?.deprecated" tone="warning">устарела</UiBadge>
      </div>

      <div class="meta-strip">
        <span v-if="row.facts?.capabilities.length" class="cap-icons">
          <span
            v-for="item in row.facts.capabilities"
            :key="item"
            class="fact-icon"
            :title="providerModelCapabilityTitle(item)"
            :aria-label="providerModelCapabilityTitle(item)"
            role="img"
          >
            <ProjectorIcon :name="capabilityIcon(item)" />
          </span>
        </span>
        <span
          v-if="row.on && row.thinking === false"
          class="fact-pill muted"
          title="Размышление отключено для этой модели"
        >
          без размышл.
        </span>
        <span v-if="contextLabel" class="fact-pill mono" title="Окно контекста">
          {{ contextLabel }}
        </span>
        <span
          v-if="priceLabel"
          class="fact-pill mono"
          :class="{ free: isFreeModel(row) }"
          title="Тариф за 1 млн токенов"
        >
          {{ priceLabel }}
        </span>
      </div>

      <button
        type="button"
        class="expand-btn"
        :class="{ active: expanded, customized }"
        :aria-expanded="Boolean(expanded)"
        :aria-label="expanded ? `Свернуть настройки ${row.id}` : `Настройки и сведения ${row.id}`"
        :title="row.on ? 'Тонкая настройка и паспорт модели' : 'Сведения о модели'"
        @click.stop="emit('expand')"
      >
        <span v-if="customized && !expanded" class="custom-dot" aria-hidden="true" />
        <ProjectorIcon
          :name="expanded ? 'chevron-up' : row.on ? 'sliders-horizontal' : 'chevron-down'"
        />
      </button>
    </div>

    <div v-if="expanded" class="inspector">
      <UiStack :gap="3">
        <ProviderModelPassport v-if="row.info" :row="row" />
        <ProviderModelSettings
          :row="row"
          @toggle="emit('toggle', $event)"
          @rename="emit('rename', $event)"
          @context="emit('context', $event)"
          @thinking="emit('thinking', $event)"
          @price="(field, value) => emit('price', field, value)"
          @apply-catalog="emit('applyCatalog')"
        />
      </UiStack>
    </div>
  </div>
</template>

<style scoped>
.model-card {
  border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  transition: background var(--t-fast);
}

.model-card:last-child {
  border-bottom: 0;
}

.model-card.expanded {
  background: color-mix(in srgb, var(--bg-2) 65%, transparent);
}

.summary-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--sp-2);
  padding: 7px var(--sp-2);
  cursor: pointer;
  user-select: none;
}

.summary-row:hover {
  background: var(--hover);
}

.toggle-cell {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}

.identity {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.model-id {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: var(--fs-xs);
  color: var(--muted);
}

.model-card.on .model-id {
  color: var(--text);
  font-weight: 500;
}

.model-alias {
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--accent);
  white-space: nowrap;
}

.kind-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.badge-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.meta-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.cap-icons {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.fact-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: var(--r-sm);
  color: var(--muted);
}

.fact-icon :deep(.projector-icon) {
  width: 14px;
  height: 14px;
}

.fact-pill {
  padding: 1px 6px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--bg-3) 70%, transparent);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}

.fact-pill.mono {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}

.fact-pill.muted {
  color: var(--muted);
}

.fact-pill.free {
  background: color-mix(in srgb, var(--run) 16%, transparent);
  color: var(--run);
}

.expand-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition:
    background var(--t-fast),
    color var(--t-fast),
    border-color var(--t-fast);
}

.expand-btn:hover,
.expand-btn.active {
  background: var(--active);
  color: var(--text);
}

.expand-btn.active {
  border-color: var(--line);
}

.expand-btn :deep(.projector-icon) {
  width: 14px;
  height: 14px;
}

.custom-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 5px;
  height: 5px;
  border-radius: var(--r-full);
  background: var(--accent);
}

.inspector {
  padding: var(--sp-3);
  padding-left: calc(var(--sp-2) + 24px);
  border-top: 1px solid color-mix(in srgb, var(--line) 55%, transparent);
}

@container (max-width: 34rem) {
  .summary-row {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }
  .meta-strip {
    grid-column: 2 / -1;
    flex-wrap: wrap;
  }
  .expand-btn {
    grid-row: 1;
    grid-column: 3;
  }
  .inspector {
    padding-left: var(--sp-3);
  }
}
</style>
