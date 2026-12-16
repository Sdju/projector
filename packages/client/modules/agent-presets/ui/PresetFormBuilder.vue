<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import PresetCodeEditor from "./PresetCodeEditor.vue";
import PresetFormPreview from "./PresetFormPreview.vue";
import PresetFormFieldCard from "./PresetFormFieldCard.vue";
import {
  createPresetField,
  parsePresetForm,
  type PresetFormField,
  type PresetFormModel,
} from "../lib/form-markup.ts";
import { serializePresetForm } from "../lib/form-serialize.ts";
import { AGENT_PRESET_LIMITS } from "@ai-projector/core/modules/agent-preset/index.ts";

const props = defineProps<{
  modelValue: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

type ViewMode = "builder" | "preview" | "code";

const mode = ref<ViewMode>("builder");
const expandedId = ref("");
const parseError = ref("");
const model = ref<PresetFormModel>({
  tag: "IntelligentForm",
  summary: "",
  submit: "",
  fields: [],
});
let internalSync = false;

function loadFromMarkup(raw: string) {
  const parsed = parsePresetForm(raw);
  if (parsed.ok) {
    model.value = parsed.model;
    parseError.value = "";
    if (!expandedId.value && parsed.model.fields.length === 1) {
      expandedId.value = parsed.model.fields[0]!.id;
    }
  } else {
    parseError.value = parsed.reason;
    mode.value = "code";
  }
}

watch(
  () => props.modelValue,
  (value) => {
    if (internalSync) {
      internalSync = false;
      return;
    }
    loadFromMarkup(value);
  },
  { immediate: true },
);

function syncToMarkup() {
  internalSync = true;
  emit("update:modelValue", serializePresetForm(model.value));
}

function addField() {
  const index = model.value.fields.length + 1;
  const created = createPresetField({
    type: "text",
    name: `field_${index}`,
    label: `Поле ${index}`,
  });
  model.value.fields.push(created);
  expandedId.value = created.id;
  syncToMarkup();
}

function duplicateField(index: number) {
  const source = model.value.fields[index];
  if (!source) return;
  const copy = createPresetField({
    ...source,
    id: undefined,
    name: `${source.name || "field"}_copy`,
    label: source.label ? `${source.label} (копия)` : "",
    options: [...source.options],
    initial: Array.isArray(source.initial) ? [...source.initial] : source.initial,
  });
  model.value.fields.splice(index + 1, 0, copy);
  expandedId.value = copy.id;
  syncToMarkup();
}

function removeField(index: number) {
  const removed = model.value.fields.splice(index, 1)[0];
  if (removed && expandedId.value === removed.id) expandedId.value = "";
  syncToMarkup();
}

function moveField(index: number, delta: -1 | 1) {
  const target = index + delta;
  if (target < 0 || target >= model.value.fields.length) return;
  const [item] = model.value.fields.splice(index, 1);
  if (!item) return;
  model.value.fields.splice(target, 0, item);
  syncToMarkup();
}

function toggleField(field: PresetFormField) {
  expandedId.value = expandedId.value === field.id ? "" : field.id;
}

function formatCode() {
  const parsed = parsePresetForm(props.modelValue);
  if (parsed.ok) emit("update:modelValue", serializePresetForm(parsed.model));
}

const canUseVisual = computed(() => !parseError.value);
</script>

<template>
  <div class="form-builder">
    <div class="toolbar">
      <div class="mode-bar" role="tablist" aria-label="Режим редактирования формы">
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: mode === 'builder' }"
          :disabled="!canUseVisual"
          @click="mode = 'builder'"
        >
          Конструктор
        </button>
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: mode === 'preview' }"
          :disabled="!canUseVisual"
          @click="mode = 'preview'"
        >
          Предпросмотр
        </button>
        <button
          type="button"
          role="tab"
          class="mode-btn"
          :class="{ active: mode === 'code' }"
          @click="mode = 'code'"
        >
          Код
        </button>
      </div>
      <div class="toolbar-right">
        <UiButton
          v-if="mode === 'builder'"
          appearance="solid"
          size="sm"
          :disabled="disabled"
          @click="addField"
        >
          <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
          Добавить поле
        </UiButton>
        <UiButton
          v-else-if="mode === 'code' && canUseVisual && modelValue.trim()"
          appearance="outline"
          size="sm"
          :disabled="disabled"
          @click="formatCode"
        >
          Отформатировать
        </UiButton>
      </div>
    </div>

    <UiMessage v-if="parseError" tone="muted" variant="note" size="xs" flush>
      {{ parseError }}
    </UiMessage>

    <template v-if="mode === 'builder' && canUseVisual">
      <div v-if="!model.fields.length" class="empty-builder">
        <p>Форма не добавлена — сейчас это обычный текстовый пресет.</p>
        <UiButton appearance="outline" size="sm" :disabled="disabled" @click="addField">
          <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
          Добавить первое поле
        </UiButton>
      </div>

      <template v-else>
        <div class="two-col">
          <UiField v-slot="{ control }" label="заголовок формы">
            <UiControl
              v-bind="control"
              :value="model.summary"
              :disabled="disabled"
              placeholder="Например: Обновление из git"
              @input="
                model.summary = ($event.target as HTMLInputElement).value;
                syncToMarkup();
              "
            />
          </UiField>
          <UiField v-slot="{ control }" label="текст кнопки отправки">
            <UiControl
              v-bind="control"
              :value="model.submit"
              :disabled="disabled"
              placeholder="Например: Отправить"
              @input="
                model.submit = ($event.target as HTMLInputElement).value;
                syncToMarkup();
              "
            />
          </UiField>
        </div>

        <div class="fields-list">
          <PresetFormFieldCard
            v-for="(field, index) in model.fields"
            :key="field.id"
            :field="field"
            :index="index"
            :total="model.fields.length"
            :expanded="expandedId === field.id"
            :disabled="!!disabled"
            @toggle="toggleField(field)"
            @move="(delta) => moveField(index, delta)"
            @duplicate="duplicateField(index)"
            @remove="removeField(index)"
            @changed="syncToMarkup"
          />
        </div>
      </template>
    </template>

    <PresetFormPreview v-else-if="mode === 'preview' && canUseVisual" :model="model" />

    <div v-else class="code-pane">
      <PresetCodeEditor
        :model-value="modelValue"
        :maxlength="AGENT_PRESET_LIMITS.form"
        :disabled="disabled"
        placeholder='<IntelligentForm summary="Настройки">…</IntelligentForm>'
        @update:model-value="emit('update:modelValue', $event)"
      />
      <div class="code-foot">
        <span class="control-hint">
          Очистите поле, чтобы убрать форму и сделать пресет обычным текстовым запросом.
        </span>
        <span class="counter">{{ modelValue.length }} / {{ AGENT_PRESET_LIMITS.form }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.form-builder {
  display: grid;
  gap: var(--sp-3);
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.mode-bar {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  gap: 2px;
}
.mode-btn {
  padding: 4px 10px;
  border: 0;
  border-radius: calc(var(--r-md) - 2px);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: 500;
  cursor: pointer;
}
.mode-btn:hover:not(:disabled) {
  color: var(--text);
}
.mode-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.mode-btn.active {
  background: var(--bg-4, var(--active));
  color: var(--text);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.empty-builder {
  display: grid;
  gap: var(--sp-2);
  justify-items: center;
  padding: var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
  text-align: center;
}
.empty-builder p {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--sp-3);
}
.fields-list {
  display: grid;
  gap: var(--sp-2);
}
.code-pane {
  display: grid;
  gap: var(--sp-2);
}
.code-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.control-hint {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.counter {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  flex-shrink: 0;
}
</style>
