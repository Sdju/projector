<script setup lang="ts">
import { ref, watch } from "vue";
import type {
  PluginSecretMeta,
  PluginSettingField,
  PluginSettingsState,
  PluginSettingValue,
} from "@ai-projector/core/modules/plugins/index.ts";
import UiBadge from "../../common/ui/UiBadge.vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiMessage from "../../common/ui/UiMessage.vue";
import type { PluginInfo } from "./client.ts";

const props = defineProps<{
  plugin: PluginInfo;
  commands: { run: (id: string, args?: unknown) => Promise<unknown> | unknown };
}>();

const loading = ref(false);
const saving = ref(false);
const error = ref("");
const status = ref("");
const diagnostics = ref<string[]>([]);
const draft = ref<Record<string, PluginSettingValue | "">>({});
const secretDraft = ref<Record<string, string>>({});
const secretMeta = ref<Record<string, PluginSecretMeta>>({});

function applyState(state: PluginSettingsState) {
  diagnostics.value = state.diagnostics;
  secretMeta.value = state.secrets;
  const next: Record<string, PluginSettingValue | ""> = {};
  for (const field of props.plugin.settings) {
    if (field.type === "secret") continue;
    if (Object.hasOwn(state.values, field.id)) {
      next[field.id] = state.values[field.id]!;
    } else if (field.type === "boolean") {
      next[field.id] = false;
    } else {
      next[field.id] = "";
    }
  }
  draft.value = next;
  secretDraft.value = {};
}

async function load() {
  loading.value = true;
  error.value = "";
  status.value = "";
  try {
    const state = (await props.commands.run("ide.plugin.settings.get", {
      id: props.plugin.id,
    })) as PluginSettingsState;
    applyState(state);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "Не удалось загрузить настройки";
  } finally {
    loading.value = false;
  }
}

function parsedValue(field: PluginSettingField): PluginSettingValue | null {
  const raw = draft.value[field.id];
  if (field.type === "boolean") return raw === true;
  if (field.type === "number" || field.type === "integer") {
    if (raw === "" || raw === undefined) return null;
    const numeric = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(numeric)) throw new Error(`${field.title}: укажите число`);
    return numeric;
  }
  return typeof raw === "string" ? raw : String(raw ?? "");
}

async function save() {
  saving.value = true;
  error.value = "";
  status.value = "";
  try {
    const values: Record<string, unknown> = {};
    const secrets: Record<string, string | null> = {};
    for (const field of props.plugin.settings) {
      if (field.type === "secret") {
        const nextSecret = secretDraft.value[field.id];
        if (typeof nextSecret === "string" && nextSecret.length > 0) {
          secrets[field.id] = nextSecret;
        }
      } else {
        values[field.id] = parsedValue(field);
      }
    }
    const state = (await props.commands.run("ide.plugin.settings.save", {
      id: props.plugin.id,
      values,
      ...(Object.keys(secrets).length ? { secrets } : {}),
    })) as PluginSettingsState;
    applyState(state);
    status.value = "Настройки сохранены";
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "Не удалось сохранить настройки";
  } finally {
    saving.value = false;
  }
}

async function clearSecret(field: PluginSettingField) {
  saving.value = true;
  error.value = "";
  status.value = "";
  try {
    const state = (await props.commands.run("ide.plugin.settings.save", {
      id: props.plugin.id,
      secrets: { [field.id]: null },
    })) as PluginSettingsState;
    applyState(state);
    status.value = `Секрет «${field.title}» удалён`;
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "Не удалось удалить секрет";
  } finally {
    saving.value = false;
  }
}

function optionLabel(field: PluginSettingField, index: number, value: string | number): string {
  return field.enumLabels?.[index] ?? String(value);
}

watch(
  () => props.plugin.id,
  () => {
    void load();
  },
  { immediate: true },
);
</script>

<template>
  <form class="plugin-settings-form" @submit.prevent="save">
    <UiMessage v-for="(item, index) in diagnostics" :key="index" tone="warning" size="xs" wrap>
      {{ item }}
    </UiMessage>

    <div v-for="field in plugin.settings" :key="field.id" class="field">
      <div class="field-head">
        <label :for="`plugin-setting-${field.id}`">{{ field.title }}</label>
        <UiBadge v-if="field.type === 'secret' && secretMeta[field.id]?.configured" tone="info">
          {{ secretMeta[field.id]?.backend === "keyring" ? "keyring" : "файл" }}
        </UiBadge>
        <UiBadge v-else-if="field.type === 'secret'">не задан</UiBadge>
      </div>
      <p v-if="field.description" class="hint">{{ field.description }}</p>

      <label v-if="field.type === 'boolean'" class="checkbox-row">
        <input
          :id="`plugin-setting-${field.id}`"
          type="checkbox"
          :checked="draft[field.id] === true"
          :disabled="loading || saving"
          @change="draft[field.id] = ($event.target as HTMLInputElement).checked"
        />
        <span>{{ draft[field.id] === true ? "Включено" : "Выключено" }}</span>
      </label>

      <select
        v-else-if="field.enum"
        :id="`plugin-setting-${field.id}`"
        class="control"
        :value="String(draft[field.id] ?? '')"
        :disabled="loading || saving"
        @change="
          draft[field.id] =
            field.type === 'string'
              ? ($event.target as HTMLSelectElement).value
              : Number(($event.target as HTMLSelectElement).value)
        "
      >
        <option v-for="(option, index) in field.enum" :key="String(option)" :value="String(option)">
          {{ optionLabel(field, index, option) }}
        </option>
      </select>

      <textarea
        v-else-if="field.type === 'string' && field.multiline"
        :id="`plugin-setting-${field.id}`"
        class="control"
        rows="3"
        :value="String(draft[field.id] ?? '')"
        :maxlength="field.maxLength"
        :placeholder="field.placeholder"
        :disabled="loading || saving"
        @input="draft[field.id] = ($event.target as HTMLTextAreaElement).value"
      />

      <input
        v-else-if="field.type === 'number' || field.type === 'integer'"
        :id="`plugin-setting-${field.id}`"
        class="control"
        type="number"
        :step="field.type === 'integer' ? 1 : 'any'"
        :min="field.min"
        :max="field.max"
        :placeholder="field.placeholder"
        :value="draft[field.id] ?? ''"
        :disabled="loading || saving"
        @input="draft[field.id] = ($event.target as HTMLInputElement).value"
      />

      <div v-else-if="field.type === 'secret'" class="secret-row">
        <input
          :id="`plugin-setting-${field.id}`"
          class="control"
          type="password"
          autocomplete="new-password"
          :maxlength="field.maxLength"
          :placeholder="
            secretMeta[field.id]?.configured
              ? 'Сохранён · введите новое значение для замены'
              : (field.placeholder ?? 'Введите секрет')
          "
          :value="secretDraft[field.id] ?? ''"
          :disabled="loading || saving"
          @input="secretDraft[field.id] = ($event.target as HTMLInputElement).value"
        />
        <UiButton
          v-if="secretMeta[field.id]?.configured"
          type="button"
          size="sm"
          appearance="quiet"
          :disabled="loading || saving"
          @click="clearSecret(field)"
        >
          Очистить
        </UiButton>
      </div>

      <input
        v-else
        :id="`plugin-setting-${field.id}`"
        class="control"
        type="text"
        :maxlength="field.maxLength"
        :placeholder="field.placeholder"
        :value="String(draft[field.id] ?? '')"
        :disabled="loading || saving"
        @input="draft[field.id] = ($event.target as HTMLInputElement).value"
      />
    </div>

    <div class="footer">
      <UiButton type="submit" size="sm" appearance="solid" :disabled="loading || saving">
        Сохранить
      </UiButton>
    </div>

    <UiMessage v-if="error || status" role="status" size="xs" :tone="error ? 'danger' : undefined">
      {{ error || status }}
    </UiMessage>
  </form>
</template>

<style scoped>
.plugin-settings-form {
  display: grid;
  gap: var(--sp-3);
}
.field {
  display: grid;
  gap: var(--sp-1);
}
.field-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.field-head label {
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.hint {
  margin: 0;
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.control {
  width: 100%;
  padding: var(--sp-1) var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-xs);
}
.checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.secret-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.footer {
  display: flex;
  justify-content: flex-start;
}
</style>
