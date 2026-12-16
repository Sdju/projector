<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import { OPTION_FIELD_TYPES, type PresetFormField } from "../lib/form-markup.ts";

const props = defineProps<{ field: PresetFormField; disabled: boolean }>();
const emit = defineEmits<{ changed: [] }>();

function addOption() {
  props.field.options.push(`Вариант ${props.field.options.length + 1}`);
  emit("changed");
}

function updateOption(idx: number, next: string) {
  const field = props.field;
  const prev = field.options[idx];
  field.options[idx] = next;
  if (field.initial === prev) field.initial = next;
  else if (Array.isArray(field.initial)) {
    field.initial = field.initial.map((item) => (item === prev ? next : item));
  }
  emit("changed");
}

function removeOption(idx: number) {
  const field = props.field;
  const [removed] = field.options.splice(idx, 1);
  if (field.initial === removed) field.initial = undefined;
  else if (Array.isArray(field.initial)) {
    field.initial = field.initial.filter((item) => item !== removed);
  }
  emit("changed");
}

function isOptionDefault(option: string): boolean {
  const field = props.field;
  if (field.type === "checks") {
    return Array.isArray(field.initial) && field.initial.includes(option);
  }
  return field.initial === option;
}

function toggleOptionDefault(option: string) {
  const field = props.field;
  if (field.type === "checks") {
    const current = Array.isArray(field.initial) ? field.initial : [];
    field.initial = current.includes(option)
      ? current.filter((item) => item !== option)
      : [...current, option];
  } else {
    field.initial = field.initial === option ? undefined : option;
  }
  emit("changed");
}
</script>

<template>
  <div v-if="OPTION_FIELD_TYPES.has(field.type)" class="options-block">
    <div class="options-head">
      <span class="sublabel">Варианты (отметьте значения по умолчанию)</span>
      <UiButton appearance="quiet" size="sm" :disabled="disabled" @click="addOption">
        <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
        Вариант
      </UiButton>
    </div>
    <div v-for="(option, optIdx) in field.options" :key="optIdx" class="option-row">
      <input
        :type="field.type === 'checks' ? 'checkbox' : 'radio'"
        :name="`default-${field.id}`"
        :checked="isOptionDefault(option)"
        :disabled="disabled"
        title="Выбран по умолчанию"
        @click="toggleOptionDefault(option)"
      />
      <UiControl
        :value="option"
        :disabled="disabled"
        @input="updateOption(optIdx, ($event.target as HTMLInputElement).value)"
      />
      <button
        type="button"
        class="mini-btn danger"
        title="Удалить вариант"
        aria-label="Удалить вариант"
        :disabled="disabled"
        @click="removeOption(optIdx)"
      >
        <ProjectorIcon name="x" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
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
.btn-icon {
  width: 13px;
  height: 13px;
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
</style>
