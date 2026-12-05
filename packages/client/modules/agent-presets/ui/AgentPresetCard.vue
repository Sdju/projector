<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import PresetFormBuilder from "./PresetFormBuilder.vue";
import { computed, reactive, ref, watch } from "vue";
import {
  AGENT_PRESET_LIMITS,
  type AgentPreset,
  type AgentPresetDraft,
} from "@ai-projector/core/modules/agent-preset/index.ts";

const props = defineProps<{ preset: AgentPreset; busy: boolean }>();
const emit = defineEmits<{
  save: [value: AgentPresetDraft];
  duplicate: [value: AgentPresetDraft];
  remove: [];
}>();

type PresetTab = "prompt" | "form";

const activeTab = ref<PresetTab>("prompt");
const error = ref("");
const draft = reactive({ title: "", description: "", prompt: "", form: "" });

function adopt(preset: AgentPreset) {
  draft.title = preset.title;
  draft.description = preset.description ?? "";
  draft.prompt = preset.prompt;
  draft.form = preset.form ?? "";
  error.value = "";
}

watch(() => props.preset, adopt, { immediate: true });

const hasForm = computed(() => draft.form.trim().length > 0);

const dirty = computed(
  () =>
    draft.title.trim() !== props.preset.title ||
    draft.description.trim() !== (props.preset.description ?? "") ||
    draft.prompt.trim() !== props.preset.prompt ||
    draft.form.trim() !== (props.preset.form ?? ""),
);

function payloadOfDraft(): AgentPresetDraft {
  return {
    title: draft.title.trim(),
    prompt: draft.prompt.trim(),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    ...(draft.form.trim() ? { form: draft.form.trim() } : {}),
  };
}

function save() {
  if (!draft.title.trim()) {
    error.value = "Укажите название пресета";
    activeTab.value = "prompt";
    return;
  }
  if (!draft.prompt.trim() && !draft.form.trim()) {
    error.value = "Заполните текст запроса или добавьте форму";
    activeTab.value = "prompt";
    return;
  }
  error.value = "";
  emit("save", payloadOfDraft());
}

function duplicate() {
  const base = payloadOfDraft();
  emit("duplicate", {
    ...base,
    title: `${base.title || props.preset.title} (копия)`.slice(0, AGENT_PRESET_LIMITS.title),
  });
}

function revert() {
  adopt(props.preset);
}

function remove() {
  if (confirm(`Удалить пресет «${props.preset.title}»?`)) emit("remove");
}
</script>

<template>
  <UiCard as="section" appearance="frame" class="preset" :data-preset-id="preset.id">
    <header class="editor-head">
      <div class="identity">
        <span class="kind-icon" :class="{ form: hasForm }" aria-hidden="true">
          <ProjectorIcon :name="hasForm ? 'layout-template' : 'sparkles'" />
        </span>
        <div class="identity-copy">
          <div class="title-row">
            <h4>{{ draft.title.trim() || preset.title || "Без названия" }}</h4>
            <UiBadge :tone="hasForm ? 'info' : 'neutral'">{{
              hasForm ? "форма" : "текст"
            }}</UiBadge>
            <UiBadge v-if="dirty" tone="warning">Не сохранено</UiBadge>
          </div>
          <p class="subtitle">
            {{
              draft.description.trim() ||
              (hasForm
                ? "Открывает форму на стартовом экране чата"
                : "Подставляет готовый запрос в поле ввода")
            }}
          </p>
        </div>
      </div>
      <UiInline :gap="2" class="head-actions">
        <UiButton appearance="solid" size="sm" :busy="busy" :disabled="busy || !dirty" @click="save"
          >Сохранить</UiButton
        >
        <UiButton
          v-if="dirty"
          appearance="quiet"
          size="sm"
          :disabled="busy"
          title="Отменить несохранённые правки"
          @click="revert"
          >Отменить</UiButton
        >
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          title="Создать копию пресета"
          @click="duplicate"
        >
          <ProjectorIcon name="copy" class="btn-icon" aria-hidden="true" />
        </UiButton>
        <UiButton appearance="outline" size="sm" :disabled="busy" @click="remove">Удалить</UiButton>
      </UiInline>
    </header>

    <nav class="tabs" role="tablist" aria-label="Разделы настроек пресета">
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'prompt'"
        :class="{ active: activeTab === 'prompt' }"
        @click="activeTab = 'prompt'"
      >
        Запрос
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'form'"
        :class="{ active: activeTab === 'form' }"
        @click="activeTab = 'form'"
      >
        Форма
        <span v-if="hasForm" class="tab-dot" aria-hidden="true" />
      </button>
    </nav>

    <div v-if="activeTab === 'prompt'" class="tab-pane">
      <div class="two-col">
        <UiField v-slot="{ control }" label="название чипа">
          <UiControl
            v-bind="control"
            :value="draft.title"
            :maxlength="AGENT_PRESET_LIMITS.title"
            :disabled="busy"
            placeholder="Например: Ревью изменений"
            @input="draft.title = ($event.target as HTMLInputElement).value"
          />
        </UiField>
        <UiField v-slot="{ control }" label="описание (подсказка)">
          <UiControl
            v-bind="control"
            :value="draft.description"
            :maxlength="AGENT_PRESET_LIMITS.description"
            :disabled="busy"
            placeholder="Когда выбирать этот пресет"
            @input="draft.description = ($event.target as HTMLInputElement).value"
          />
        </UiField>
      </div>

      <div class="chip-preview">
        <span class="preview-label">На стартовом экране:</span>
        <span class="preview-chip" :title="draft.description.trim() || undefined">
          <ProjectorIcon
            :name="hasForm ? 'layout-template' : 'sparkles'"
            class="preview-icon"
            aria-hidden="true"
          />
          <span>{{ draft.title.trim() || "Название пресета" }}</span>
        </span>
      </div>

      <UiField v-slot="{ control }" label="текст запроса">
        <textarea
          v-bind="control"
          class="text-area"
          :value="draft.prompt"
          :maxlength="AGENT_PRESET_LIMITS.prompt"
          :disabled="busy"
          rows="8"
          placeholder="Что должен сделать агент после нажатия на пресет"
          @input="draft.prompt = ($event.target as HTMLTextAreaElement).value"
        />
        <div class="field-foot">
          <span class="control-hint">
            Попадает в поле ввода при нажатии на чип. Можно оставить пустым, если задана форма.
          </span>
          <span class="counter">{{ draft.prompt.length }} / {{ AGENT_PRESET_LIMITS.prompt }}</span>
        </div>
      </UiField>
    </div>

    <div v-else class="tab-pane">
      <PresetFormBuilder v-model="draft.form" :disabled="busy" />
    </div>

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <UiHint class="footer-hint"> Пресет появляется на пустом экране чата у всех агентов. </UiHint>
  </UiCard>
</template>

<style scoped>
.preset {
  display: grid;
  gap: var(--sp-3);
  align-content: start;
}
.editor-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.identity {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-width: 0;
  flex: 1;
}
.kind-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
}
.kind-icon.form {
  background: color-mix(in srgb, var(--info, #3b82f6) 14%, var(--bg-2));
  border-color: color-mix(in srgb, var(--info, #3b82f6) 38%, var(--line));
  color: var(--info, #3b82f6);
}
.kind-icon svg {
  width: 17px;
  height: 17px;
}
.identity-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
h4 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.subtitle {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.head-actions {
  flex-shrink: 0;
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.tabs {
  display: flex;
  gap: var(--sp-1);
  border-bottom: 1px solid var(--line);
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: var(--sp-2) var(--sp-3);
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
  cursor: pointer;
}
.tab:hover {
  color: var(--text);
}
.tab.active {
  color: var(--text);
  border-bottom-color: var(--info, var(--text));
}
.tab-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--info, #3b82f6);
}
.tab-pane {
  display: grid;
  gap: var(--sp-3);
}
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: var(--sp-3);
}
.chip-preview {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.preview-label {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.preview-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-3);
  color: var(--text);
  font-size: var(--fs-xs);
}
.preview-icon {
  width: 13px;
  height: 13px;
  color: var(--muted);
}
.form-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.text-area {
  width: 100%;
  min-height: 140px;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  font: var(--fs-xs) / 1.55 var(--sans);
  resize: vertical;
  box-sizing: border-box;
}
.text-area.mono {
  min-height: 200px;
  font-family: var(--mono);
}
.text-area:focus {
  outline: none;
  border-color: var(--line-strong);
}
.field-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.control-hint {
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.control-hint code {
  font-family: var(--mono);
  color: var(--text);
}
.counter {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  flex-shrink: 0;
}
.footer-hint {
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
</style>
