<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import PresetCodeEditor from "./PresetCodeEditor.vue";
import PresetFormPreview from "./PresetFormPreview.vue";
import {
  NUMERIC_FIELD_TYPES,
  OPTION_FIELD_TYPES,
  PRESET_FIELD_TYPES,
  createPresetField,
  parsePresetForm,
  type PresetFieldType,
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

function typeLabel(type: PresetFieldType): string {
  return PRESET_FIELD_TYPES.find((item) => item.value === type)?.label ?? type;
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

function changeFieldType(field: PresetFormField, next: PresetFieldType) {
  field.type = next;
  if (OPTION_FIELD_TYPES.has(next) && !field.options.length) {
    field.options = ["Вариант 1", "Вариант 2"];
  }
  if (next === "checks") {
    field.initial = typeof field.initial === "string" && field.initial ? [field.initial] : [];
  } else if (next === "switch") {
    field.initial = field.initial === true;
  } else if (NUMERIC_FIELD_TYPES.has(next)) {
    field.initial = typeof field.initial === "number" ? field.initial : undefined;
  } else if (Array.isArray(field.initial)) {
    field.initial = field.initial[0] ?? "";
  } else if (typeof field.initial === "boolean") {
    field.initial = "";
  }
  syncToMarkup();
}

function addOption(field: PresetFormField) {
  field.options.push(`Вариант ${field.options.length + 1}`);
  syncToMarkup();
}

function updateOption(field: PresetFormField, idx: number, next: string) {
  const prev = field.options[idx];
  field.options[idx] = next;
  if (field.initial === prev) field.initial = next;
  else if (Array.isArray(field.initial)) {
    field.initial = field.initial.map((item) => (item === prev ? next : item));
  }
  syncToMarkup();
}

function removeOption(field: PresetFormField, idx: number) {
  const [removed] = field.options.splice(idx, 1);
  if (field.initial === removed) field.initial = undefined;
  else if (Array.isArray(field.initial)) {
    field.initial = field.initial.filter((item) => item !== removed);
  }
  syncToMarkup();
}

function isOptionDefault(field: PresetFormField, option: string): boolean {
  if (field.type === "checks") {
    return Array.isArray(field.initial) && field.initial.includes(option);
  }
  return field.initial === option;
}

function toggleOptionDefault(field: PresetFormField, option: string) {
  if (field.type === "checks") {
    const current = Array.isArray(field.initial) ? field.initial : [];
    field.initial = current.includes(option)
      ? current.filter((item) => item !== option)
      : [...current, option];
  } else {
    field.initial = field.initial === option ? undefined : option;
  }
  syncToMarkup();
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
          <div
            v-for="(field, index) in model.fields"
            :key="field.id"
            class="field-card"
            :class="{ open: expandedId === field.id }"
          >
            <div class="field-head">
              <button
                type="button"
                class="field-toggle"
                :aria-expanded="expandedId === field.id"
                @click="expandedId = expandedId === field.id ? '' : field.id"
              >
                <ProjectorIcon
                  :name="expandedId === field.id ? 'chevron-down' : 'chevron-right'"
                  class="chev"
                  aria-hidden="true"
                />
                <span class="field-title">{{ field.label || field.name || "Без названия" }}</span>
                <UiBadge tone="neutral">{{ typeLabel(field.type) }}</UiBadge>
                <span v-if="field.name" class="field-key">{{ field.name }}</span>
              </button>
              <div class="field-actions">
                <button
                  type="button"
                  class="mini-btn"
                  title="Выше"
                  aria-label="Переместить выше"
                  :disabled="disabled || index === 0"
                  @click="moveField(index, -1)"
                >
                  <ProjectorIcon name="arrow-up" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  title="Ниже"
                  aria-label="Переместить ниже"
                  :disabled="disabled || index === model.fields.length - 1"
                  @click="moveField(index, 1)"
                >
                  <ProjectorIcon name="arrow-down" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="mini-btn"
                  title="Дублировать поле"
                  aria-label="Дублировать поле"
                  :disabled="disabled"
                  @click="duplicateField(index)"
                >
                  <ProjectorIcon name="copy" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="mini-btn danger"
                  title="Удалить поле"
                  aria-label="Удалить поле"
                  :disabled="disabled"
                  @click="removeField(index)"
                >
                  <ProjectorIcon name="x" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div v-if="expandedId === field.id" class="field-body">
              <div class="three-col">
                <UiField v-slot="{ control }" label="подпись">
                  <UiControl
                    v-bind="control"
                    :value="field.label"
                    :disabled="disabled"
                    placeholder="Как увидит пользователь"
                    @input="
                      field.label = ($event.target as HTMLInputElement).value;
                      syncToMarkup();
                    "
                  />
                </UiField>
                <UiField v-slot="{ control }" label="тип поля">
                  <UiControl
                    as="select"
                    v-bind="control"
                    :value="field.type"
                    :disabled="disabled"
                    @change="
                      changeFieldType(
                        field,
                        ($event.target as HTMLSelectElement).value as PresetFieldType,
                      )
                    "
                  >
                    <option
                      v-for="item in PRESET_FIELD_TYPES"
                      :key="item.value"
                      :value="item.value"
                    >
                      {{ item.label }}
                    </option>
                  </UiControl>
                </UiField>
                <UiField v-slot="{ control }" label="ключ (name)">
                  <UiControl
                    v-bind="control"
                    :value="field.name"
                    :disabled="disabled"
                    placeholder="branch"
                    @input="
                      field.name = ($event.target as HTMLInputElement).value;
                      syncToMarkup();
                    "
                  />
                </UiField>
              </div>

              <div class="two-col">
                <UiField v-slot="{ control }" label="подсказка (hint)">
                  <UiControl
                    v-bind="control"
                    :value="field.hint"
                    :disabled="disabled"
                    placeholder="Пояснение под полем"
                    @input="
                      field.hint = ($event.target as HTMLInputElement).value;
                      syncToMarkup();
                    "
                  />
                </UiField>
                <UiField
                  v-if="field.type === 'text' || field.type === 'textarea'"
                  v-slot="{ control }"
                  label="плейсхолдер"
                >
                  <UiControl
                    v-bind="control"
                    :value="field.placeholder"
                    :disabled="disabled"
                    placeholder="Пример значения"
                    @input="
                      field.placeholder = ($event.target as HTMLInputElement).value;
                      syncToMarkup();
                    "
                  />
                </UiField>
                <UiField v-else-if="field.type === 'switch'" label="по умолчанию">
                  <label class="inline-check">
                    <input
                      type="checkbox"
                      :checked="field.initial === true"
                      :disabled="disabled"
                      @change="
                        field.initial = ($event.target as HTMLInputElement).checked;
                        syncToMarkup();
                      "
                    />
                    <span>Включён по умолчанию</span>
                  </label>
                </UiField>
              </div>

              <div v-if="OPTION_FIELD_TYPES.has(field.type)" class="options-block">
                <div class="options-head">
                  <span class="sublabel">Варианты (отметьте значения по умолчанию)</span>
                  <UiButton
                    appearance="quiet"
                    size="sm"
                    :disabled="disabled"
                    @click="addOption(field)"
                  >
                    <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
                    Вариант
                  </UiButton>
                </div>
                <div v-for="(option, optIdx) in field.options" :key="optIdx" class="option-row">
                  <input
                    :type="field.type === 'checks' ? 'checkbox' : 'radio'"
                    :name="`default-${field.id}`"
                    :checked="isOptionDefault(field, option)"
                    :disabled="disabled"
                    title="Выбран по умолчанию"
                    @click="toggleOptionDefault(field, option)"
                  />
                  <UiControl
                    :value="option"
                    :disabled="disabled"
                    @input="updateOption(field, optIdx, ($event.target as HTMLInputElement).value)"
                  />
                  <button
                    type="button"
                    class="mini-btn danger"
                    title="Удалить вариант"
                    aria-label="Удалить вариант"
                    :disabled="disabled"
                    @click="removeOption(field, optIdx)"
                  >
                    <ProjectorIcon name="x" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div v-if="field.type === 'textarea'" class="two-col">
                <UiField v-slot="{ control }" label="строк (rows)">
                  <UiControl
                    v-bind="control"
                    type="number"
                    min="1"
                    max="20"
                    :value="String(field.rows ?? 3)"
                    :disabled="disabled"
                    @input="
                      field.rows = Number(($event.target as HTMLInputElement).value) || undefined;
                      syncToMarkup();
                    "
                  />
                </UiField>
              </div>

              <div v-if="NUMERIC_FIELD_TYPES.has(field.type)" class="four-col">
                <UiField v-slot="{ control }" label="мин">
                  <UiControl
                    v-bind="control"
                    type="number"
                    :value="field.min === undefined ? '' : String(field.min)"
                    :disabled="disabled"
                    @input="
                      field.min =
                        ($event.target as HTMLInputElement).value === ''
                          ? undefined
                          : Number(($event.target as HTMLInputElement).value);
                      syncToMarkup();
                    "
                  />
                </UiField>
                <UiField v-slot="{ control }" label="макс">
                  <UiControl
                    v-bind="control"
                    type="number"
                    :value="field.max === undefined ? '' : String(field.max)"
                    :disabled="disabled"
                    @input="
                      field.max =
                        ($event.target as HTMLInputElement).value === ''
                          ? undefined
                          : Number(($event.target as HTMLInputElement).value);
                      syncToMarkup();
                    "
                  />
                </UiField>
                <UiField v-slot="{ control }" label="шаг">
                  <UiControl
                    v-bind="control"
                    type="number"
                    :value="field.step === undefined ? '' : String(field.step)"
                    :disabled="disabled"
                    @input="
                      field.step =
                        ($event.target as HTMLInputElement).value === ''
                          ? undefined
                          : Number(($event.target as HTMLInputElement).value);
                      syncToMarkup();
                    "
                  />
                </UiField>
                <UiField v-slot="{ control }" label="единица">
                  <UiControl
                    v-bind="control"
                    :value="field.unit"
                    :disabled="disabled"
                    placeholder="%"
                    @input="
                      field.unit = ($event.target as HTMLInputElement).value;
                      syncToMarkup();
                    "
                  />
                </UiField>
              </div>

              <label class="inline-check">
                <input
                  type="checkbox"
                  :checked="field.required"
                  :disabled="disabled"
                  @change="
                    field.required = ($event.target as HTMLInputElement).checked;
                    syncToMarkup();
                  "
                />
                <span>Обязательное поле</span>
              </label>
            </div>
          </div>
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
.three-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: var(--sp-2);
}
.four-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(100px, 1fr));
  gap: var(--sp-2);
}
.fields-list {
  display: grid;
  gap: var(--sp-2);
}
.field-card {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  overflow: hidden;
}
.field-card.open {
  border-color: var(--line-strong);
}
.field-head {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  padding: 4px var(--sp-2);
}
.field-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 4px;
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.chev {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  color: var(--faint);
}
.field-title {
  font-size: var(--fs-xs);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.field-key {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.field-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.mini-btn {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  padding: 0;
}
.mini-btn:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line);
  background: var(--bg-3);
}
.mini-btn.danger:hover:not(:disabled) {
  color: var(--err, var(--text));
}
.mini-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.mini-btn svg {
  width: 13px;
  height: 13px;
}
.field-body {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border-top: 1px solid var(--line);
  background: var(--bg);
}
.options-block {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.options-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.sublabel {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.option-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.option-row > :deep(*) {
  min-width: 0;
}
.option-row > input[type="radio"],
.option-row > input[type="checkbox"] {
  flex-shrink: 0;
  cursor: pointer;
}
.inline-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  color: var(--muted);
  cursor: pointer;
}
.code-pane {
  display: grid;
  gap: var(--sp-2);
}
.code-area {
  width: 100%;
  min-height: 220px;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  font: var(--fs-xs) / 1.55 var(--mono);
  resize: vertical;
  box-sizing: border-box;
}
.code-area:focus {
  outline: none;
  border-color: var(--line-strong);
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
