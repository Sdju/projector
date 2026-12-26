<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiEditorCard, type EditorCardTab } from "../../ui/UiEditorCard/index.ts";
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
const tabs = computed<EditorCardTab[]>(() => [
  { id: "prompt", label: "Запрос" },
  { id: "form", label: "Форма", dot: hasForm.value },
]);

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
  <UiEditorCard
    class="preset"
    :data-preset-id="preset.id"
    :title="draft.title.trim() || preset.title || 'Без названия'"
    :dirty="dirty"
    :busy="busy"
    :error="error"
    :tabs="tabs"
    :active-tab="activeTab"
    tabs-label="Разделы настроек пресета"
    duplicate-title="Создать копию пресета"
    @update:active-tab="activeTab = $event as PresetTab"
    @save="save"
    @revert="revert"
    @duplicate="duplicate"
    @remove="remove"
  >
    <template #avatar>
      <span class="kind-icon" :class="{ form: hasForm || isWorkflow }" aria-hidden="true">
        <ProjectorIcon
          :name="isWorkflow ? 'waypoints' : hasForm ? 'layout-template' : 'sparkles'"
        />
      </span>
    </template>

    <template #badges>
      <UiBadge v-if="isWorkflow" tone="info">workflow</UiBadge>
      <UiBadge :tone="hasForm ? 'info' : 'neutral'">{{ hasForm ? "форма" : "текст" }}</UiBadge>
    </template>

    <template #subtitle>
      {{
        draft.description.trim() ||
        (isWorkflow
          ? `Запускает workflow ${draft.workflowId.trim() || "…"}`
          : hasForm
            ? "Открывает форму на стартовом экране чата"
            : "Подставляет готовый запрос в поле ввода")
      }}
    </template>

    <AgentPresetPromptTab
      v-if="activeTab === 'prompt'"
      :draft="draft"
      :workflows="workflows"
      :canvases="canvases"
      :workflow-list-id="workflowListId"
      :canvas-title-list-id="canvasTitleListId"
      :is-workflow="isWorkflow"
      :has-form="hasForm"
      :busy="busy"
    />
    <PresetFormBuilder v-else v-model="draft.form" :disabled="busy" />

    <template #footer>
      {{
        isWorkflow
          ? "Пресет workflow запускается из меню «Новая сессия» и из панели Workflows. Если указан Canvas, открывается документ, а не только вкладка запуска."
          : "Пресет агента появляется на пустом экране чата у всех агентов."
      }}
    </template>
  </UiEditorCard>
</template>

<style scoped>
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
</style>
