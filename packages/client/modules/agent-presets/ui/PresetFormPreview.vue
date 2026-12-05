<script setup lang="ts">
import { reactive, watch } from "vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import type { PresetFormModel } from "../lib/form-markup.ts";

const props = defineProps<{ model: PresetFormModel }>();

const values = reactive<Record<string, unknown>>({});

function resetValues() {
  for (const key of Object.keys(values)) delete values[key];
  for (const field of props.model.fields) {
    const key = field.name || field.id;
    if (field.type === "checks") {
      values[key] = Array.isArray(field.initial) ? [...field.initial] : [];
    } else if (field.type === "switch") {
      values[key] = field.initial === true;
    } else if (field.type === "number" || field.type === "slider") {
      values[key] =
        typeof field.initial === "number"
          ? field.initial
          : typeof field.min === "number"
            ? field.min
            : 0;
    } else {
      values[key] = typeof field.initial === "string" ? field.initial : "";
    }
  }
}

watch(() => props.model, resetValues, { immediate: true, deep: true });

function keyOf(field: PresetFormModel["fields"][number]): string {
  return field.name || field.id;
}

function toggleCheck(key: string, option: string) {
  const current = Array.isArray(values[key]) ? (values[key] as string[]) : [];
  values[key] = current.includes(option)
    ? current.filter((item) => item !== option)
    : [...current, option];
}
</script>

<template>
  <div class="preview-card">
    <div v-if="model.summary" class="preview-summary">{{ model.summary }}</div>
    <p v-if="!model.fields.length" class="preview-empty">
      В форме пока нет полей — добавьте их в конструкторе.
    </p>
    <div v-else class="preview-fields">
      <UiField
        v-for="field in model.fields"
        :key="field.id"
        :label="field.label || field.name || 'Поле'"
        :hint="field.hint || undefined"
      >
        <UiControl
          v-if="field.type === 'text' || field.type === 'date' || field.type === 'time'"
          :type="field.type"
          :value="String(values[keyOf(field)] ?? '')"
          :placeholder="field.placeholder || undefined"
          @input="values[keyOf(field)] = ($event.target as HTMLInputElement).value"
        />
        <UiControl
          v-else-if="field.type === 'textarea'"
          as="textarea"
          :rows="field.rows || 3"
          :value="String(values[keyOf(field)] ?? '')"
          :placeholder="field.placeholder || undefined"
          @input="values[keyOf(field)] = ($event.target as HTMLTextAreaElement).value"
        />
        <UiControl
          v-else-if="field.type === 'select'"
          as="select"
          :value="String(values[keyOf(field)] ?? '')"
          @change="values[keyOf(field)] = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="option in field.options" :key="option" :value="option">
            {{ option }}
          </option>
        </UiControl>
        <div v-else-if="field.type === 'radio'" class="choice-list">
          <label v-for="option in field.options" :key="option" class="choice-item">
            <input
              type="radio"
              :name="`preview-${field.id}`"
              :checked="values[keyOf(field)] === option"
              @change="values[keyOf(field)] = option"
            />
            <span>{{ option }}</span>
          </label>
        </div>
        <div v-else-if="field.type === 'checks'" class="choice-list">
          <label v-for="option in field.options" :key="option" class="choice-item">
            <input
              type="checkbox"
              :checked="
                Array.isArray(values[keyOf(field)]) &&
                (values[keyOf(field)] as string[]).includes(option)
              "
              @change="toggleCheck(keyOf(field), option)"
            />
            <span>{{ option }}</span>
          </label>
        </div>
        <div v-else-if="field.type === 'segmented'" class="segmented">
          <button
            v-for="option in field.options"
            :key="option"
            type="button"
            class="seg-btn"
            :class="{ active: values[keyOf(field)] === option }"
            @click="values[keyOf(field)] = option"
          >
            {{ option }}
          </button>
        </div>
        <label v-else-if="field.type === 'switch'" class="choice-item">
          <input
            type="checkbox"
            :checked="values[keyOf(field)] === true"
            @change="values[keyOf(field)] = ($event.target as HTMLInputElement).checked"
          />
          <span>{{ field.placeholder || "Включено" }}</span>
        </label>
        <div v-else-if="field.type === 'slider'" class="slider-row">
          <input
            type="range"
            :min="field.min ?? 0"
            :max="field.max ?? 100"
            :step="field.step ?? 1"
            :value="Number(values[keyOf(field)] ?? 0)"
            @input="values[keyOf(field)] = Number(($event.target as HTMLInputElement).value)"
          />
          <span class="slider-val">{{ values[keyOf(field)] }}{{ field.unit }}</span>
        </div>
        <UiControl
          v-else-if="field.type === 'number'"
          type="number"
          :min="field.min"
          :max="field.max"
          :step="field.step"
          :value="String(values[keyOf(field)] ?? '')"
          @input="values[keyOf(field)] = Number(($event.target as HTMLInputElement).value)"
        />
      </UiField>
    </div>
    <div v-if="model.fields.length" class="preview-foot">
      <UiButton appearance="solid" size="sm" disabled>
        {{ model.submit || "Отправить" }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.preview-card {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.preview-summary {
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.preview-empty {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.preview-fields {
  display: grid;
  gap: var(--sp-3);
}
.choice-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-3);
}
.choice-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  color: var(--text);
  cursor: pointer;
}
.segmented {
  display: inline-flex;
  flex-wrap: wrap;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg);
  gap: 2px;
  width: fit-content;
}
.seg-btn {
  padding: 4px 10px;
  border: 0;
  border-radius: calc(var(--r-md) - 2px);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  cursor: pointer;
}
.seg-btn.active {
  background: var(--active);
  color: var(--text);
}
.slider-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
}
.slider-row input {
  flex: 1;
}
.slider-val {
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
}
.preview-foot {
  display: flex;
  justify-content: flex-end;
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
</style>
