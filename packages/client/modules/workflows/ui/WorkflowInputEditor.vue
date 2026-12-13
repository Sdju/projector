<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { WorkflowInputSchema } from "@ai-projector/core/modules/workflows/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiDisclosureSummary from "../../../common/ui/UiDisclosureSummary.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import {
  asInputSchema,
  findInputDraft,
  makeInputDraft,
  readInputDraft,
  readInputJson,
} from "../model/input.ts";
import WorkflowSchemaField from "./WorkflowSchemaField.vue";

const props = defineProps<{
  savedInput?: Record<string, unknown>;
  schema?: WorkflowInputSchema | null;
  projectId?: string;
  workflowId: string;
}>();
const json = ref(props.schema ? "" : "{}");
const jsonMode = ref(false);
const schemaOpen = ref(false);
const modeError = ref("");
const draft = ref(
  props.schema ? makeInputDraft("Входные данные", props.schema, true, props.savedInput) : undefined,
);
const schemaSource = computed(() => JSON.stringify(props.schema, null, 2));
const id = useId();

function readInput(): unknown {
  return draft.value && !jsonMode.value ? readInputDraft(draft.value) : readInputJson(json.value);
}
defineExpose({ readInput });

const commands = useCommandScope(`workflow-input:${props.workflowId}:${id}`, () => ({
  surface: "workflow-detail",
  projectId: props.projectId ?? null,
}));
commands.scope.registerCommand({
  id: "ide.workflow.input.schema.toggle",
  title: "Показать или скрыть входную схему workflow",
  description: "Раскрывает схему входных данных в карточке запуска workflow.",
  palette: false,
  enabled: () => Boolean(draft.value),
  run: () => (schemaOpen.value = !schemaOpen.value),
});
commands.scope.registerCommand({
  id: "ide.workflow.input.mode.toggle",
  title: "Переключить редактор параметров workflow",
  description: "Переносит текущие значения между формой параметров и редактором JSON.",
  palette: false,
  run() {
    if (!props.schema || !draft.value) return;
    try {
      const input = readInput();
      if (jsonMode.value)
        draft.value = makeInputDraft("Входные данные", props.schema, true, input, false);
      else json.value = JSON.stringify(input, null, 2) ?? "";
      jsonMode.value = !jsonMode.value;
      modeError.value = "";
    } catch (error) {
      modeError.value = error instanceof Error ? error.message : String(error);
    }
  },
});
commands.scope.registerCommand({
  id: "ide.workflow.input.item.add",
  title: "Добавить элемент входного массива",
  description: "Добавляет поле элемента в выбранный массив параметров workflow.",
  palette: false,
  run(args) {
    const { parentKey } = commandArgs(args);
    const parent = findInputDraft(draft.value, parentKey);
    if (parent?.kind !== "array" || parent.children.length >= (parent.schema.maxItems ?? Infinity))
      return;
    parent.children.push(
      makeInputDraft(String(parent.children.length + 1), asInputSchema(parent.schema.items), true),
    );
  },
});
commands.scope.registerCommand({
  id: "ide.workflow.input.item.remove",
  title: "Удалить элемент входного массива",
  description: "Удаляет выбранный элемент из массива параметров workflow.",
  palette: false,
  run(args) {
    const { parentKey, key } = commandArgs(args);
    const parent = findInputDraft(draft.value, parentKey);
    if (parent?.kind === "array")
      parent.children = parent.children.filter((child) => child.key !== key);
  },
});
</script>

<template>
  <div class="workflow-editor" @input="modeError = ''">
    <div class="workflow-editor-header">
      <h3>
        <span><ProjectorIcon name="play" :size="14" /></span>Параметры запуска
      </h3>
      <div v-if="draft && !$slots.default" class="workflow-editor-tools">
        <UiButton
          class="workflow-schema-toggle"
          size="sm"
          appearance="quiet"
          :active="schemaOpen"
          :aria-expanded="schemaOpen"
          :aria-controls="`${id}-schema`"
          @click="commands.run('ide.workflow.input.schema.toggle')"
        >
          <ProjectorIcon name="list-tree" :size="14" />Схема
        </UiButton>
        <UiButton
          v-if="draft.kind !== 'json' || jsonMode"
          class="workflow-mode-toggle"
          size="sm"
          :active="jsonMode"
          :aria-pressed="jsonMode"
          @click="commands.run('ide.workflow.input.mode.toggle')"
        >
          <ProjectorIcon name="code" :size="14" />JSON
        </UiButton>
      </div>
    </div>
    <slot v-if="$slots.default" />
    <template v-else-if="draft">
      <pre
        v-show="schemaOpen"
        :id="`${id}-schema`"
        class="workflow-schema-source"
        tabindex="0"
        aria-label="Схема входных данных"
        >{{ schemaSource }}</pre>
      <label v-if="jsonMode" class="workflow-json-field">
        Входные данные · JSON
        <UiControl v-model="json" as="textarea" appearance="inset" mono rows="8" />
      </label>
      <WorkflowSchemaField
        v-else
        :draft="draft"
        :project-id="projectId"
        root
        @add="(parent) => commands.run('ide.workflow.input.item.add', { parentKey: parent.key })"
        @remove="
          (parent, key) =>
            commands.run('ide.workflow.input.item.remove', { parentKey: parent.key, key })
        "
      />
      <p v-if="modeError" class="workflow-editor-error" role="alert">{{ modeError }}</p>
    </template>
    <template v-else>
      <p class="workflow-editor-note">
        {{
          schema === null
            ? "Схема входных данных недоступна."
            : "У workflow нет объявленных входных параметров."
        }}
      </p>
      <details class="workflow-schema">
        <UiDisclosureSummary variant="fit"
          ><ProjectorIcon name="code" :size="14" />Передать JSON</UiDisclosureSummary
        >
        <label class="workflow-json-field">
          Входные данные · JSON
          <UiControl v-model="json" as="textarea" appearance="inset" mono rows="6" />
        </label>
      </details>
    </template>
  </div>
</template>

<style scoped>
.workflow-editor,
.workflow-json-field {
  display: grid;
  gap: var(--sp-3);
  min-width: 0;
}
.workflow-editor {
  container-type: inline-size;
}
.workflow-editor-header,
.workflow-editor-header h3,
.workflow-editor-tools {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.workflow-editor-header {
  flex-wrap: wrap;
  justify-content: space-between;
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.workflow-editor-header h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-md);
}
.workflow-editor-header h3 span {
  display: grid;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  place-items: center;
  border-radius: var(--r-sm);
  color: var(--accent);
  background: var(--active);
}
.workflow-editor-header :is(.workflow-mode-toggle, .workflow-schema-toggle).active {
  border-color: var(--line-strong);
  background: var(--active);
  color: var(--accent);
}
@container (max-width: 24rem) {
  .workflow-editor-tools svg {
    display: none;
  }
}
.workflow-schema {
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.workflow-schema-source {
  margin: 0;
  padding: var(--sp-3);
  max-height: 20rem;
  overflow: auto;
  color: var(--text-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-sunken);
}
.workflow-json-field {
  font-size: var(--fs-xs);
}
.workflow-editor-note,
.workflow-editor-error {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.workflow-editor-error {
  color: var(--err);
}
</style>
