<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import PresetFormBuilder from "./PresetFormBuilder.vue";
import AgentPresetPromptTab from "./AgentPresetPromptTab.vue";
import { computed, reactive, ref, useId, watch } from "vue";
import {
  AGENT_PRESET_LIMITS,
  type AgentPreset,
  type AgentPresetDraft,
} from "@ai-projector/core/modules/agent-preset/index.ts";
import type { PresetCanvasSummary, PresetWorkflowOption } from "../api.ts";
import {
  adoptPresetDraft,
  createPresetDraft,
  isPresetDraftDirty,
  payloadOfPresetDraft,
} from "../model/preset-draft.ts";

const props = withDefaults(
  defineProps<{
    preset: AgentPreset;
    busy: boolean;
    workflows?: PresetWorkflowOption[];
    canvases?: PresetCanvasSummary[];
  }>(),
  { workflows: () => [], canvases: () => [] },
);
const emit = defineEmits<{
  save: [value: AgentPresetDraft];
  duplicate: [value: AgentPresetDraft];
  remove: [];
}>();

type PresetTab = "prompt" | "form";

const workflowListId = `preset-wf-${useId()}`;
const canvasTitleListId = `preset-cv-${useId()}`;
const activeTab = ref<PresetTab>("prompt");
const error = ref("");
const draft = reactive(createPresetDraft());

function adopt(preset: AgentPreset) {
  adoptPresetDraft(draft, preset);
  error.value = "";
}

watch(() => props.preset, adopt, { immediate: true });

const hasForm = computed(() => draft.form.trim().length > 0);
const isWorkflow = computed(() => draft.executor === "workflow");
const dirty = computed(() => isPresetDraftDirty(draft, props.preset));

function save() {
  if (!draft.title.trim()) {
    error.value = "Укажите название пресета";
    activeTab.value = "prompt";
    return;
  }
  if (isWorkflow.value && !draft.workflowId.trim()) {
    error.value = "Укажите id workflow для запуска";
    activeTab.value = "prompt";
    return;
  }
  if (!isWorkflow.value && !draft.prompt.trim() && !draft.form.trim()) {
    error.value = "Заполните текст запроса или добавьте форму";
    activeTab.value = "prompt";
    return;
  }
  try {
    const payload = payloadOfPresetDraft(draft);
    error.value = "";
    emit("save", payload);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Некорректные параметры workflow";
    activeTab.value = "prompt";
  }
}

function duplicate() {
  try {
    const base = payloadOfPresetDraft(draft);
    emit("duplicate", {
      ...base,
      title: `${base.title || props.preset.title} (копия)`.slice(0, AGENT_PRESET_LIMITS.title),
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Некорректные параметры workflow";
  }
}

function revert() {
  adopt(props.preset);
}

async function remove() {
  if (
    await confirmDialog({
      title: `Удалить пресет «${props.preset.title}»?`,
      confirmLabel: "Удалить",
      tone: "danger",
    })
  )
    emit("remove");
}
</script>

<template>
  <UiCard as="section" appearance="frame" class="preset" :data-preset-id="preset.id">
    <header class="editor-head">
      <div class="identity">
        <span class="kind-icon" :class="{ form: hasForm || isWorkflow }" aria-hidden="true">
          <ProjectorIcon
            :name="isWorkflow ? 'waypoints' : hasForm ? 'layout-template' : 'sparkles'"
          />
        </span>
        <div class="identity-copy">
          <div class="title-row">
            <h4>{{ draft.title.trim() || preset.title || "Без названия" }}</h4>
            <UiBadge v-if="isWorkflow" tone="info">workflow</UiBadge>
            <UiBadge :tone="hasForm ? 'info' : 'neutral'">{{
              hasForm ? "форма" : "текст"
            }}</UiBadge>
            <UiBadge v-if="dirty" tone="warning">Не сохранено</UiBadge>
          </div>
          <p class="subtitle">
            {{
              draft.description.trim() ||
              (isWorkflow
                ? `Запускает workflow ${draft.workflowId.trim() || "…"}`
                : hasForm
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
      <AgentPresetPromptTab
        :draft="draft"
        :workflows="workflows"
        :canvases="canvases"
        :workflow-list-id="workflowListId"
        :canvas-title-list-id="canvasTitleListId"
        :is-workflow="isWorkflow"
        :has-form="hasForm"
        :busy="busy"
      />
    </div>

    <div v-else class="tab-pane">
      <PresetFormBuilder v-model="draft.form" :disabled="busy" />
    </div>

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <UiHint class="footer-hint">
      {{
        isWorkflow
          ? "Пресет workflow запускается из меню «Новая сессия» и из панели Workflows. Если указан Canvas, открывается документ, а не только вкладка запуска."
          : "Пресет агента появляется на пустом экране чата у всех агентов."
      }}
    </UiHint>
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
.footer-hint {
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
</style>
