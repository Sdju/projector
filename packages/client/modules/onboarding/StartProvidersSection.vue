<script setup lang="ts">
import { computed, ref } from "vue";
import UiBadge from "../../common/ui/UiBadge.vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiCard from "../../common/ui/UiCard.vue";
import UiControl from "../../common/ui/UiControl.vue";
import UiField from "../../common/ui/UiField.vue";
import UiFormGrid from "../../common/ui/UiFormGrid.vue";
import UiHint from "../../common/ui/UiHint.vue";
import UiInline from "../../common/ui/UiInline.vue";
import UiMessage from "../../common/ui/UiMessage.vue";
import UiStack from "../../common/ui/UiStack.vue";
import {
  providerKindExtra,
  useProviders,
  type OpenAIProviderPublic,
  type ProviderKind,
} from "../provider/index.ts";
import { isProviderConfigured } from "./model.ts";

interface QuickProviderOption {
  id: string;
  label: string;
  kind: ProviderKind;
  patch?: Partial<OpenAIProviderPublic>;
}

const QUICK_OPTIONS: readonly QuickProviderOption[] = [
  {
    id: "openai",
    label: "OpenAI API",
    kind: "custom",
    patch: {
      name: "OpenAI",
      url: "https://api.openai.com/v1",
      thinkingStyle: "openai",
      models: [{ id: "gpt-4.1", alias: "gpt-4.1" }],
    },
  },
  { id: "deepseek", label: "DeepSeek", kind: "deepseek" },
  { id: "openrouter", label: "OpenRouter", kind: "openrouter" },
  { id: "opencode-go", label: "OpenCode Go", kind: "opencode-go" },
  { id: "chatgpt", label: "ChatGPT (подписка)", kind: "chatgpt" },
  { id: "qwencloud", label: "Qwen Cloud", kind: "qwencloud" },
  { id: "local", label: "Локальный (Ollama / LM Studio)", kind: "local" },
  { id: "custom", label: "Другой OpenAI API", kind: "custom" },
];

const emit = defineEmits<{ saved: [] }>();

const {
  providers,
  activeProviderId,
  saving,
  error,
  keyDrafts,
  addProvider,
  patchProvider,
  setKeyDraft,
  setActive,
  save,
  presetFor,
} = useProviders();

const editingId = ref<string | null>(null);
const localMessage = ref("");

const configured = computed(() => providers.value.filter(isProviderConfigured));
const editing = computed(() => providers.value.find((item) => item.id === editingId.value) ?? null);
const preset = computed(() => presetFor(editing.value?.kind ?? "custom"));
const extra = computed(() => providerKindExtra(editing.value?.kind));

const primaryModel = computed({
  get: () => editing.value?.models[0]?.id ?? "",
  set: (value: string) => {
    const target = editing.value;
    if (!target) return;
    const trimmed = value.trim();
    const rest = target.models.slice(1);
    patchProvider(target.id, {
      models: trimmed ? [{ id: trimmed, alias: trimmed }, ...rest] : rest,
    });
  },
});

function pickQuick(option: QuickProviderOption): void {
  localMessage.value = "";
  const existing = providers.value.find((item) =>
    option.id === "openai"
      ? item.url.includes("api.openai.com")
      : item.kind === option.kind && !isProviderConfigured(item),
  );
  if (existing) {
    if (option.patch) patchProvider(existing.id, option.patch);
    editingId.value = existing.id;
    return;
  }
  const id = addProvider(option.kind);
  if (option.patch) patchProvider(id, option.patch);
  editingId.value = id;
}

function editProvider(id: string): void {
  localMessage.value = "";
  editingId.value = editingId.value === id ? null : id;
}

async function saveEditing(): Promise<void> {
  const target = editing.value;
  if (!target) return;
  localMessage.value = "";
  patchProvider(target.id, { enabled: true });
  await save();
  if (!error.value) {
    if (isProviderConfigured(target) && activeProviderId.value !== target.id) {
      await setActive(target.id);
    }
    localMessage.value = `Провайдер «${target.name || target.kind}» сохранён`;
    if (isProviderConfigured(target)) editingId.value = null;
    emit("saved");
  }
}
</script>

<template>
  <UiStack :gap="3">
    <div v-if="configured.length" class="provider-list">
      <div v-for="item in configured" :key="item.id" class="provider-row">
        <div class="provider-info">
          <UiInline :gap="2" justify="normal" wrap>
            <span class="provider-name">{{ item.name }}</span>
            <UiBadge tone="info">{{
              item.id === activeProviderId ? "по умолчанию" : "готов"
            }}</UiBadge>
            <UiBadge v-if="item.account" mono>{{ item.account }}</UiBadge>
          </UiInline>
          <span class="provider-url u-truncate">{{ item.url }}</span>
        </div>
        <UiButton size="sm" @click="editProvider(item.id)">
          {{ editingId === item.id ? "Свернуть" : "Изменить" }}
        </UiButton>
      </div>
    </div>

    <UiInline :gap="2" justify="normal" wrap>
      <UiButton
        v-for="option in QUICK_OPTIONS"
        :key="option.id"
        size="sm"
        shape="chip"
        @click="pickQuick(option)"
      >
        + {{ option.label }}
      </UiButton>
    </UiInline>

    <UiCard v-if="editing" class="editor-card">
      <UiStack :gap="3">
        <UiInline justify="between" :gap="2">
          <strong class="editor-title">{{ editing.name || preset.label }}</strong>
          <UiButton appearance="quiet" size="sm" @click="editingId = null">Скрыть</UiButton>
        </UiInline>

        <UiFormGrid>
          <UiField v-slot="{ control }" label="название">
            <UiControl
              v-bind="control"
              :value="editing.name"
              placeholder="Название провайдера"
              @input="
                patchProvider(editing.id, { name: ($event.target as HTMLInputElement).value })
              "
            />
          </UiField>
          <UiField v-slot="{ control }" label="модель по умолчанию">
            <UiControl
              v-bind="control"
              v-model="primaryModel"
              spellcheck="false"
              :placeholder="preset.model || 'например, gpt-4.1'"
            />
          </UiField>
        </UiFormGrid>

        <UiFormGrid layout="wide-end">
          <UiField v-slot="{ control }" label="url">
            <UiControl
              v-bind="control"
              :value="editing.url"
              spellcheck="false"
              :disabled="preset.urlEditable === false"
              :placeholder="preset.urlPlaceholder || preset.url || 'https://…'"
              @input="patchProvider(editing.id, { url: ($event.target as HTMLInputElement).value })"
            />
          </UiField>
          <UiField v-if="preset.auth !== 'oauth'" v-slot="{ control }" label="api key">
            <UiControl
              v-bind="control"
              type="password"
              autocomplete="off"
              :value="keyDrafts[editing.id] ?? ''"
              :placeholder="editing.hasApiKey ? 'сохранён — введите новый' : preset.keyPlaceholder"
              @input="setKeyDraft(editing.id, ($event.target as HTMLInputElement).value)"
            />
          </UiField>
        </UiFormGrid>

        <UiHint>{{ preset.hint }}</UiHint>
        <component :is="extra.component" v-if="extra" :provider="editing" />

        <UiInline v-if="preset.auth !== 'oauth'" justify="end" :gap="2">
          <UiButton appearance="solid" :busy="saving" @click="saveEditing">
            Сохранить провайдер
          </UiButton>
        </UiInline>
      </UiStack>
    </UiCard>

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>
    <UiMessage v-else-if="localMessage" tone="muted" size="xs" flush role="status">
      {{ localMessage }}
    </UiMessage>
  </UiStack>
</template>

<style scoped>
.provider-list {
  display: grid;
  gap: var(--sp-2);
}
.provider-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.provider-info {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.provider-name {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 500;
}
.provider-url {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.editor-card {
  margin-top: var(--sp-1);
}
.editor-title {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 500;
}
</style>
