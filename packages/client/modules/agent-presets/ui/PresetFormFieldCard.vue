<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import {
  NUMERIC_FIELD_TYPES,
  OPTION_FIELD_TYPES,
  PRESET_FIELD_TYPES,
  type PresetFieldType,
  type PresetFormField,
} from "../lib/form-markup.ts";
import PresetFormOptionsEditor from "./PresetFormOptionsEditor.vue";

const props = defineProps<{
  field: PresetFormField;
  index: number;
  total: number;
  expanded: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{
  toggle: [];
  move: [delta: -1 | 1];
  duplicate: [];
  remove: [];
  changed: [];
}>();

function typeLabel(type: PresetFieldType): string {
  return PRESET_FIELD_TYPES.find((item) => item.value === type)?.label ?? type;
}

function changeFieldType(next: PresetFieldType) {
  const field = props.field;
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
  emit("changed");
}
</script>

<template>
  <div class="field-card" :class="{ open: expanded }">
    <div class="field-head">
      <button type="button" class="field-toggle" :aria-expanded="expanded" @click="emit('toggle')">
        <ProjectorIcon
          :name="expanded ? 'chevron-down' : 'chevron-right'"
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
          @click="emit('move', -1)"
        >
          <ProjectorIcon name="arrow-up" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="mini-btn"
          title="Ниже"
          aria-label="Переместить ниже"
          :disabled="disabled || index === total - 1"
          @click="emit('move', 1)"
        >
          <ProjectorIcon name="arrow-down" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="mini-btn"
          title="Дублировать поле"
          aria-label="Дублировать поле"
          :disabled="disabled"
          @click="emit('duplicate')"
        >
          <ProjectorIcon name="copy" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="mini-btn danger"
          title="Удалить поле"
          aria-label="Удалить поле"
          :disabled="disabled"
          @click="emit('remove')"
        >
          <ProjectorIcon name="x" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="expanded" class="field-body">
      <div class="three-col">
        <UiField v-slot="{ control }" label="подпись">
          <UiControl
            v-bind="control"
            :value="field.label"
            :disabled="disabled"
            placeholder="Как увидит пользователь"
            @input="
              field.label = ($event.target as HTMLInputElement).value;
              emit('changed');
            "
          />
        </UiField>
        <UiField v-slot="{ control }" label="тип поля">
          <UiControl
            as="select"
            v-bind="control"
            :value="field.type"
            :disabled="disabled"
            @change="changeFieldType(($event.target as HTMLSelectElement).value as PresetFieldType)"
          >
            <option v-for="item in PRESET_FIELD_TYPES" :key="item.value" :value="item.value">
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
              emit('changed');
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
              emit('changed');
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
              emit('changed');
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
                emit('changed');
              "
            />
            <span>Включён по умолчанию</span>
          </label>
        </UiField>
      </div>

      <PresetFormOptionsEditor :field="field" :disabled="disabled" @changed="emit('changed')" />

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
              emit('changed');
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
              emit('changed');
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
              emit('changed');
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
              emit('changed');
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
              emit('changed');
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
            emit('changed');
          "
        />
        <span>Обязательное поле</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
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
.inline-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  color: var(--muted);
  cursor: pointer;
}
</style>
