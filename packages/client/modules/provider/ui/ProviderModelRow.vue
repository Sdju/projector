<script setup lang="ts">
import { computed } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import {
  providerModelCapabilityTitle,
  providerModelKindOf,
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
  modalityIcon,
  modalityTitle,
} from "../model/model-facts.ts";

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

const PRICE_FIELDS = [
  ["input", "вход"],
  ["output", "выход"],
  ["cacheRead", "из кэша"],
] as const;

const CONTEXT_PRESETS = [
  { label: "128K", tokens: "128000" },
  { label: "200K", tokens: "200000" },
  { label: "1M", tokens: "1000000" },
] as const;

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
const canApplyCatalog = computed(
  () => props.row.on && Boolean(props.row.info?.price || props.row.info?.contextTokens),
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
        <!-- Паспорт из каталога провайдера -->
        <div v-if="row.info" class="passport">
          <UiInline wrap justify="between" :gap="2">
            <UiInline wrap :gap="2">
              <span class="passport-kind">
                <ProjectorIcon :name="kindIcon(providerModelKindOf(row.info))" aria-hidden="true" />
                {{ providerModelKindTitle(providerModelKindOf(row.info)) }}
              </span>
              <span
                v-if="(row.info.input ?? []).length || (row.info.output ?? []).length"
                class="modality-flow"
              >
                <span
                  v-for="item in row.info.input ?? []"
                  :key="`in-${item}`"
                  class="modality-icon"
                  :title="modalityTitle('вход', item)"
                  :aria-label="modalityTitle('вход', item)"
                  role="img"
                >
                  <ProjectorIcon :name="modalityIcon(item)" />
                </span>
                <ProjectorIcon
                  v-if="(row.info.input ?? []).length && (row.info.output ?? []).length"
                  name="arrow-right"
                  class="flow-arrow"
                  aria-hidden="true"
                />
                <span
                  v-for="item in row.info.output ?? []"
                  :key="`out-${item}`"
                  class="modality-icon"
                  :title="modalityTitle('выход', item)"
                  :aria-label="modalityTitle('выход', item)"
                  role="img"
                >
                  <ProjectorIcon :name="modalityIcon(item)" />
                </span>
              </span>
            </UiInline>
            <UiInline wrap :gap="2" class="passport-links">
              <a
                v-if="row.info.source"
                :href="row.info.source"
                target="_blank"
                rel="noreferrer"
                class="passport-link"
              >
                каталог
                <ProjectorIcon name="external-link" class="tiny-icon" aria-hidden="true" />
              </a>
              <span v-if="row.info.checkedAt" class="passport-date">
                {{ row.info.checkedAt }}
              </span>
            </UiInline>
          </UiInline>

          <p v-if="row.info.description" class="passport-desc">{{ row.info.description }}</p>
          <p v-if="row.info.priceNote" class="passport-note">{{ row.info.priceNote }}</p>

          <UiInline v-if="row.facts?.capabilities.length" wrap :gap="1" class="passport-caps">
            <span v-for="cap in row.facts.capabilities" :key="cap" class="cap-chip">
              <ProjectorIcon :name="capabilityIcon(cap)" class="tiny-icon" aria-hidden="true" />
              {{ providerModelCapabilityTitle(cap) }}
            </span>
          </UiInline>
        </div>

        <!-- Тонкая настройка подключённой модели -->
        <template v-if="row.on">
          <div class="tune-grid">
            <UiField v-slot="{ control }" label="имя для агента">
              <UiControl
                v-bind="control"
                mono
                :aria-label="`Имя модели ${row.id}`"
                :value="row.alias"
                :placeholder="row.id"
                spellcheck="false"
                @input="emit('rename', ($event.target as HTMLInputElement).value)"
              />
            </UiField>

            <UiField v-slot="{ control }" label="окно контекста, токенов">
              <div class="ctx-control">
                <UiControl
                  v-bind="control"
                  mono
                  type="number"
                  min="1000"
                  step="1000"
                  :aria-label="`Окно контекста ${row.id}, токенов`"
                  :value="row.contextTokens"
                  placeholder="128000"
                  @input="emit('context', ($event.target as HTMLInputElement).value)"
                />
                <div class="ctx-presets">
                  <button
                    v-for="preset in CONTEXT_PRESETS"
                    :key="preset.label"
                    type="button"
                    class="preset-chip"
                    :class="{ active: String(row.contextTokens ?? '') === preset.tokens }"
                    @click="emit('context', preset.tokens)"
                  >
                    {{ preset.label }}
                  </button>
                </div>
              </div>
            </UiField>
          </div>

          <div class="price-block">
            <UiInline justify="between" wrap :gap="2">
              <span class="field-kicker">цена за 1 млн токенов</span>
              <button
                v-if="canApplyCatalog"
                type="button"
                class="catalog-fill"
                @click="emit('applyCatalog')"
              >
                заполнить из каталога
              </button>
            </UiInline>
            <div class="price-grid">
              <UiField
                v-for="[field, label] in PRICE_FIELDS"
                :key="field"
                v-slot="{ control }"
                :label="label"
              >
                <UiControl
                  v-bind="control"
                  mono
                  type="number"
                  min="0"
                  step="any"
                  :aria-label="`Цена ${label} ${row.id}, за 1 млн токенов`"
                  :value="row.price?.[field]"
                  placeholder="—"
                  @input="emit('price', field, ($event.target as HTMLInputElement).value)"
                />
              </UiField>
            </div>
            <UiHint>
              Вход и выход обязательны для подсчёта стоимости ответа и чата; «из кэша» по умолчанию
              равна входу.
            </UiHint>
          </div>

          <label class="thinking-toggle">
            <UiControl
              type="checkbox"
              :aria-label="`Размышление ${row.id}`"
              :model-value="row.thinking !== false"
              @update:model-value="emit('thinking', Boolean($event))"
            />
            <span>
              Поддерживает размышление
              <span class="toggle-hint">— показывать переключатель в чате агента</span>
            </span>
          </label>
        </template>

        <!-- Действие для модели из каталога, которая ещё не подключена -->
        <UiInline v-else justify="between" wrap :gap="2">
          <UiHint
            >Подключите модель, чтобы она появилась у агента и открылась тонкая настройка.</UiHint
          >
          <UiButton appearance="solid" size="sm" @click="emit('toggle', true)">
            Подключить модель
          </UiButton>
        </UiInline>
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

.badge-icon,
.tiny-icon {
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

.passport {
  display: grid;
  gap: 6px;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--bg) 55%, transparent);
}

.passport-kind {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--text-2);
  font-size: var(--fs-2xs);
  font-weight: 600;
}

.passport-kind :deep(.projector-icon) {
  width: 13px;
  height: 13px;
}

.modality-flow {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.modality-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  color: var(--text-2);
}

.modality-icon :deep(.projector-icon),
.flow-arrow {
  width: 14px;
  height: 14px;
}

.flow-arrow {
  color: var(--faint);
}

.passport-links {
  font-size: var(--fs-2xs);
  color: var(--faint);
}

.passport-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--accent);
  text-decoration: none;
}

.passport-link:hover {
  text-decoration: underline;
}

.passport-desc,
.passport-note {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: 1.45;
}

.passport-desc {
  color: var(--text-2);
}

.passport-note {
  color: var(--muted);
}

.passport-caps {
  padding-top: 2px;
}

.cap-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-2);
  color: var(--text-2);
  font-size: var(--fs-2xs);
}

.tune-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  align-items: start;
  gap: var(--sp-3);
}

.ctx-control {
  display: grid;
  gap: 4px;
}

.ctx-presets {
  display: flex;
  gap: 4px;
}

.preset-chip {
  padding: 1px 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  cursor: pointer;
  transition:
    border-color var(--t-fast),
    color var(--t-fast),
    background var(--t-fast);
}

.preset-chip:hover {
  border-color: var(--line-strong);
  color: var(--text);
}

.preset-chip.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--text);
}

.price-block {
  display: grid;
  gap: 6px;
}

.field-kicker {
  color: var(--muted);
  font-size: var(--fs-2xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.price-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-2);
}

.catalog-fill {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: var(--fs-xs);
  text-decoration: underline;
  cursor: pointer;
}

.thinking-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  font-size: var(--fs-xs);
  color: var(--text);
  cursor: pointer;
}

.toggle-hint {
  color: var(--muted);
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
  .price-grid {
    grid-template-columns: 1fr;
  }
}
</style>
