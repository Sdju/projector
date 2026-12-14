<script setup lang="ts">
import { computed, useId } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import WorkflowCatalogSelect from "./WorkflowCatalogSelect.vue";
import type { WorkflowInputDraft } from "../model/input.ts";

const props = defineProps<{
  draft: WorkflowInputDraft;
  projectId?: string;
  root?: boolean;
  itemIndex?: number;
}>();
const emit = defineEmits<{
  add: [draft: WorkflowInputDraft];
  remove: [draft: WorkflowInputDraft, key: number];
}>();
const id = useId();
const source = computed(() => {
  const value = props.draft.schema["x-projector-options"];
  return value === "agent" || value === "chat-role" || value === "router" ? value : undefined;
});
const label = computed(
  () =>
    props.draft.schema.title ||
    (props.itemIndex === undefined ? props.draft.name : `Элемент ${props.itemIndex + 1}`),
);
const composite = computed(() => props.draft.kind === "object" || props.draft.kind === "array");
function fullWidth(field: WorkflowInputDraft) {
  return (
    field.kind === "object" ||
    field.kind === "array" ||
    field.kind === "textarea" ||
    field.kind === "json"
  );
}
const fourColumns = computed(
  () => props.root && props.draft.children.filter((child) => !fullWidth(child)).length === 4,
);
const minimum = computed(() =>
  props.draft.schema.minimum === -Number.MAX_SAFE_INTEGER ? undefined : props.draft.schema.minimum,
);
const maximum = computed(() =>
  props.draft.schema.maximum === Number.MAX_SAFE_INTEGER ? undefined : props.draft.schema.maximum,
);
const bounds = computed(() => {
  if (minimum.value !== undefined && maximum.value !== undefined)
    return `${minimum.value}–${maximum.value}`;
  if (minimum.value !== undefined) return `от ${minimum.value}`;
  return maximum.value === undefined ? "" : `до ${maximum.value}`;
});
</script>

<template>
  <fieldset
    class="schema-field"
    :class="{
      'schema-four': fourColumns,
      'schema-root': root && draft.kind === 'object',
      'schema-group': composite && !(root && draft.kind === 'object'),
    }"
  >
    <legend v-if="composite && !(root && draft.kind === 'object')" class="schema-label">
      {{ label }}
    </legend>
    <div v-if="!composite || draft.optional" class="schema-caption">
      <label v-if="!composite" :id="`${id}-label`" :for="id" class="schema-label">{{
        label
      }}</label>
      <span v-if="bounds" :id="`${id}-bounds`" class="schema-bounds">{{ bounds }}</span>
      <label v-if="draft.optional" class="schema-option" :title="`Задать значение: ${label}`">
        <UiControl
          v-model="draft.enabled"
          type="checkbox"
          :aria-label="`Задать значение: ${label}`"
        />
        Задать
      </label>
    </div>
    <template v-if="draft.enabled">
      <template v-if="composite">
        <div
          v-for="(child, index) in draft.children"
          :key="child.key"
          class="schema-child"
          :class="{
            'schema-child-wide': fullWidth(child),
            'schema-child-number': child.kind === 'number' || child.kind === 'integer',
          }"
        >
          <WorkflowSchemaField
            :draft="child"
            :project-id="projectId"
            :item-index="draft.kind === 'array' ? index : undefined"
            @add="emit('add', $event)"
            @remove="(parent, key) => emit('remove', parent, key)"
          />
          <UiButton
            v-if="draft.kind === 'array'"
            shape="icon"
            size="sm"
            :title="`Удалить элемент ${index + 1}`"
            :aria-label="`Удалить элемент ${index + 1}`"
            @click="emit('remove', draft, child.key)"
            ><ProjectorIcon name="x"
          /></UiButton>
        </div>
        <UiButton
          v-if="draft.kind === 'array'"
          class="schema-add"
          size="sm"
          :disabled="draft.children.length >= (draft.schema.maxItems ?? Infinity)"
          @click="emit('add', draft)"
          ><ProjectorIcon name="plus" />Добавить элемент</UiButton
        >
      </template>
      <label v-else-if="draft.kind === 'boolean'" class="schema-switch">
        <UiControl
          :id="id"
          v-model="draft.value"
          :name="draft.name"
          type="checkbox"
          role="switch"
          :aria-labelledby="`${id}-label`"
          :aria-describedby="draft.schema.description ? `${id}-hint` : undefined"
        />
        <span aria-hidden="true">{{ draft.value ? "Включено" : "Выключено" }}</span>
      </label>
      <UiControl
        v-else-if="draft.kind === 'choice'"
        :id="id"
        v-model="draft.value"
        :name="draft.name"
        as="select"
        class="schema-control schema-select"
        :aria-describedby="draft.schema.description ? `${id}-hint` : undefined"
        required
      >
        <option value="" disabled>Выберите значение</option>
        <option v-for="(choice, index) in draft.choices" :key="index" :value="String(index)">
          {{ typeof choice === "string" ? choice || "Пустая строка" : JSON.stringify(choice) }}
        </option>
      </UiControl>
      <WorkflowCatalogSelect
        v-else-if="draft.kind === 'string' && source"
        :id="id"
        v-model="draft.value"
        :name="draft.name"
        :source="source"
        :project-id="projectId"
        :required="Boolean(draft.schema.minLength)"
        :aria-describedby="draft.schema.description ? `${id}-hint` : undefined"
        class="schema-control schema-select"
      />
      <UiControl
        v-else-if="draft.kind === 'textarea'"
        :id="id"
        v-model="draft.value"
        :name="draft.name"
        as="textarea"
        appearance="inset"
        class="schema-control schema-textarea"
        rows="4"
        :minlength="draft.schema.minLength"
        :maxlength="draft.schema.maxLength"
        :required="Boolean(draft.schema.minLength)"
        :aria-describedby="draft.schema.description ? `${id}-hint` : undefined"
      />
      <UiControl
        v-else-if="draft.kind === 'json'"
        :id="id"
        v-model="draft.value"
        as="textarea"
        appearance="inset"
        class="schema-control"
        rows="4"
        :aria-describedby="draft.schema.description ? `${id}-hint` : undefined"
        placeholder="Значение в формате JSON"
        required
        mono
      />
      <UiControl
        v-else
        :id="id"
        v-model="draft.value"
        :name="draft.name"
        :type="draft.kind === 'string' ? 'text' : 'number'"
        :required="draft.kind !== 'string' || Boolean(draft.schema.minLength)"
        :aria-describedby="
          [bounds && `${id}-bounds`, draft.schema.description && `${id}-hint`]
            .filter(Boolean)
            .join(' ') || undefined
        "
        :minlength="draft.schema.minLength"
        :maxlength="draft.schema.maxLength"
        :min="minimum"
        :max="maximum"
        :step="draft.kind === 'integer' ? 1 : 'any'"
        appearance="inset"
        class="schema-control"
      />
    </template>
    <p v-if="draft.schema.description" :id="`${id}-hint`" class="schema-hint">
      {{ draft.schema.description }}
    </p>
  </fieldset>
</template>

<style scoped>
.schema-field {
  display: grid;
  gap: var(--sp-2);
  padding: 0;
  margin: 0;
  min-inline-size: 0;
  border: 0;
}
.schema-group {
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
}
.schema-root {
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-3) var(--sp-4);
}
@container (19rem <= width < 32rem) {
  .schema-root {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .schema-root > .schema-child:not(.schema-child-number) {
    grid-column: 1 / -1;
  }
}
@container (min-width: 32rem) {
  .schema-root {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (min-width: 52rem) {
  .schema-root:not(.schema-four) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container (min-width: 56rem) {
  .schema-root.schema-four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.schema-root > .schema-child-wide,
.schema-root > .schema-hint {
  grid-column: 1 / -1;
}
.schema-label {
  padding: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.schema-group > .schema-label {
  padding-inline: var(--sp-1);
}
.schema-caption {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--sp-1) var(--sp-2);
}
.schema-caption .schema-label {
  flex: 1 1 auto;
}
.schema-bounds {
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-variant-numeric: tabular-nums;
}
.schema-option {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  color: var(--muted);
  cursor: pointer;
  font-size: var(--fs-xs);
}
.schema-option input {
  margin: 0;
}
.schema-control {
  min-height: var(--control-h);
}
.schema-textarea {
  resize: vertical;
  min-height: 6lh;
}
.schema-control.schema-select {
  padding-block: 0;
  font-size: var(--fs-xs);
}
.schema-switch {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-height: var(--control-h);
  width: fit-content;
  color: var(--text-2);
  font-size: var(--fs-xs);
  cursor: pointer;
}
.schema-switch input {
  appearance: none;
  position: relative;
  display: block;
  width: 32px;
  height: 18px;
  margin: 0;
  background: var(--bg-sunken);
  border-color: var(--line-strong);
  border-radius: var(--r-full);
  cursor: inherit;
}
.schema-switch input::before {
  position: absolute;
  inset: 2px auto 2px 2px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--muted);
  content: "";
}
.schema-switch input:checked {
  border-color: var(--accent);
  background: var(--active);
}
.schema-switch input:checked::before {
  inset-inline: auto 2px;
  background: var(--accent);
}
.schema-switch input:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.schema-switch:has(input:disabled),
.schema-option:has(input:disabled) {
  cursor: default;
}
.schema-hint {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.schema-child {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--sp-2);
}
.schema-child > button {
  align-self: end;
}
.schema-child > :only-child {
  grid-column: 1 / -1;
}
.schema-add {
  justify-self: start;
}
</style>
