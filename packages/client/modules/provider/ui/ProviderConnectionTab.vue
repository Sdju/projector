<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiFormGrid from "../../../common/ui/UiFormGrid.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import { THINKING_STYLES, type ProviderPreset } from "../model/presets.ts";
import type { ProviderKindExtra } from "../model/kind-extra.ts";
import type {
  OpenAIProviderPublic,
  ProviderKind,
  ProviderKindInfo,
  ThinkingStyle,
} from "../model/types.ts";

defineProps<{
  selected: OpenAIProviderPublic;
  shownKinds: ProviderKindInfo[];
  preset: ProviderPreset;
  extra: ProviderKindExtra | undefined;
  keyDraft: () => string;
  setKeyDraft: (id: string, value: string) => void;
  patchProvider: (id: string, patch: Partial<OpenAIProviderPublic>) => void;
  changeKind: (kind: ProviderKind) => void;
  remove: (id: string) => void;
}>();
</script>

<template>
  <UiStack :gap="4" class="connection-tab">
    <UiStack :gap="3" class="settings-card">
      <span class="kicker">основное и доступ</span>
      <UiFormGrid layout="wide-end">
        <UiField v-slot="{ control }" label="имя">
          <UiControl
            v-bind="control"
            aria-label="Имя провайдера"
            :value="selected.name"
            @input="patchProvider(selected.id, { name: ($event.target as HTMLInputElement).value })"
          />
        </UiField>
        <UiField v-slot="{ control }" label="тип">
          <UiControl
            as="select"
            v-bind="control"
            aria-label="Тип провайдера"
            :value="selected.kind"
            @change="changeKind(($event.target as HTMLSelectElement).value as ProviderKind)"
          >
            <option v-for="info in shownKinds" :key="info.kind" :value="info.kind">
              {{ info.title }}
            </option>
          </UiControl>
        </UiField>
      </UiFormGrid>

      <UiFormGrid layout="wide-end">
        <UiField v-slot="{ control }" label="url">
          <UiControl
            v-bind="control"
            aria-label="URL API"
            :value="selected.url"
            spellcheck="false"
            :disabled="preset.urlEditable === false"
            :placeholder="preset.urlPlaceholder || preset.url || 'https://…'"
            @input="patchProvider(selected.id, { url: ($event.target as HTMLInputElement).value })"
          />
        </UiField>
        <UiField v-if="preset.auth !== 'oauth'" v-slot="{ control }" label="api key">
          <UiControl
            v-bind="control"
            aria-label="API key"
            :value="keyDraft()"
            type="password"
            autocomplete="off"
            :placeholder="selected.hasApiKey ? 'сохранён — введите новый' : preset.keyPlaceholder"
            @input="setKeyDraft(selected.id, ($event.target as HTMLInputElement).value)"
          />
        </UiField>
      </UiFormGrid>

      <UiHint v-if="preset.hint">{{ preset.hint }}</UiHint>
      <component :is="extra.component" v-if="extra" :provider="selected" />
    </UiStack>

    <UiStack :gap="3" class="settings-card">
      <span class="kicker">поведение запросов</span>
      <UiFormGrid layout="wide-end">
        <UiField v-slot="{ control }" label="размышление">
          <UiControl
            as="select"
            v-bind="control"
            aria-label="Способ включать размышление модели"
            :value="selected.thinkingStyle"
            @change="
              patchProvider(selected.id, {
                thinkingStyle: ($event.target as HTMLSelectElement).value as ThinkingStyle,
              })
            "
          >
            <option v-for="item in THINKING_STYLES" :key="item.value" :value="item.value">
              {{ item.label }}
            </option>
          </UiControl>
        </UiField>

        <UiField v-slot="{ control }" label="запасная модель">
          <UiControl
            as="select"
            v-bind="control"
            aria-label="Запасная модель при сбоях провайдера"
            :value="selected.fallbackModel ?? ''"
            @change="
              patchProvider(selected.id, {
                fallbackModel: ($event.target as HTMLSelectElement).value,
              })
            "
          >
            <option value="">Нет</option>
            <option v-for="model in selected.models" :key="model.id" :value="model.alias">
              {{ model.alias }}
            </option>
          </UiControl>
        </UiField>
      </UiFormGrid>
    </UiStack>

    <UiInline justify="between" wrap :gap="2" class="danger-zone">
      <div>
        <div class="danger-title">Удалить провайдера</div>
        <UiHint>Удалит провайдера и список его зарегистрированных моделей из настроек.</UiHint>
      </div>
      <UiButton tone="danger" size="sm" @click="remove(selected.id)">Удалить</UiButton>
    </UiInline>
  </UiStack>
</template>

<style scoped>
.kicker {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
/* Connection tab */
.settings-card {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg-2) 45%, transparent);
}

.danger-zone {
  padding: var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--err) 30%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--err) 5%, transparent);
}

.danger-title {
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
</style>
