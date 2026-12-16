<script setup lang="ts">
import { computed } from "vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import type { ModelPrice } from "../model/types.ts";
import type { ModelRow } from "../model/model-facts.ts";

const props = defineProps<{ row: ModelRow }>();
const emit = defineEmits<{
  toggle: [on: boolean];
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

const canApplyCatalog = computed(
  () => props.row.on && Boolean(props.row.info?.price || props.row.info?.contextTokens),
);
</script>

<template>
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
        Вход и выход обязательны для подсчёта стоимости ответа и чата; «из кэша» по умолчанию равна
        входу.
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
    <UiHint>Подключите модель, чтобы она появилась у агента и открылась тонкая настройка.</UiHint>
    <UiButton appearance="solid" size="sm" @click="emit('toggle', true)">
      Подключить модель
    </UiButton>
  </UiInline>
</template>

<style scoped>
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
  .price-grid {
    grid-template-columns: 1fr;
  }
}
</style>
