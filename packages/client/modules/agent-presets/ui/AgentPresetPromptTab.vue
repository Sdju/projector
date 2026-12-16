<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import AgentPresetChipPreview from "./AgentPresetChipPreview.vue";
import { AGENT_PRESET_LIMITS } from "@ai-projector/core/modules/agent-preset/index.ts";
import type { PresetCanvasSummary, PresetWorkflowOption } from "../api.ts";
import type { PresetCardDraft } from "../model/preset-draft.ts";

defineProps<{
  draft: PresetCardDraft;
  workflows: PresetWorkflowOption[];
  canvases: PresetCanvasSummary[];
  workflowListId: string;
  canvasTitleListId: string;
  isWorkflow: boolean;
  hasForm: boolean;
  busy: boolean;
}>();
</script>

<template>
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

  <AgentPresetChipPreview
    :title="draft.title"
    :description="draft.description"
    :is-workflow="isWorkflow"
    :has-form="hasForm"
  />

  <UiField label="исполнитель">
    <UiInline :gap="2">
      <UiButton
        type="button"
        size="sm"
        :appearance="draft.executor === 'agent' ? 'solid' : 'outline'"
        :disabled="busy"
        @click="draft.executor = 'agent'"
      >
        <ProjectorIcon name="bot" class="btn-icon" aria-hidden="true" />Агент
      </UiButton>
      <UiButton
        type="button"
        size="sm"
        :appearance="draft.executor === 'workflow' ? 'solid' : 'outline'"
        :disabled="busy"
        @click="draft.executor = 'workflow'"
      >
        <ProjectorIcon name="waypoints" class="btn-icon" aria-hidden="true" />Workflow
      </UiButton>
    </UiInline>
  </UiField>

  <div v-if="isWorkflow" class="workflow-fields">
    <UiField v-slot="{ control }" label="workflow">
      <UiControl
        v-bind="control"
        :value="draft.workflowId"
        :list="workflowListId"
        :maxlength="AGENT_PRESET_LIMITS.workflowId"
        :disabled="busy"
        placeholder="Например: project/synthetic-dag-demo или builtin/commit-message"
        @input="draft.workflowId = ($event.target as HTMLInputElement).value"
      />
      <datalist :id="workflowListId">
        <option v-for="wf in workflows" :key="wf.id" :value="wf.id">{{ wf.title }}</option>
      </datalist>
      <span class="control-hint">
        Значения полей формы (если задана) передаются прямо в <code>input</code> workflow.
      </span>
    </UiField>
    <UiField v-slot="{ control }" label="базовый вход (JSON, необязательно)">
      <textarea
        v-bind="control"
        class="text-area text-area-mono"
        :value="draft.workflowInputJson"
        :disabled="busy"
        rows="3"
        placeholder='{"mode": "deep"}'
        @input="draft.workflowInputJson = ($event.target as HTMLTextAreaElement).value"
      />
    </UiField>
    <UiField v-slot="{ control }" label="Canvas (название, необязательно)">
      <UiControl
        v-bind="control"
        :value="draft.canvasTitle"
        :list="canvasTitleListId"
        :maxlength="AGENT_PRESET_LIMITS.canvasTitle"
        :disabled="busy"
        placeholder="Например: Публикация Projector"
        @input="draft.canvasTitle = ($event.target as HTMLInputElement).value"
      />
      <datalist :id="canvasTitleListId">
        <option
          v-for="item in canvases.filter((entry) => !entry.archived)"
          :key="item.id"
          :value="item.title"
        >
          {{ item.id }}
        </option>
      </datalist>
      <span class="control-hint">
        Документ с таким названием находится или создаётся. На запуске workflow привязывается к
        блоку, вкладка Canvas показывает статус, вопросы и результат.
      </span>
    </UiField>
    <UiField v-slot="{ control }" label="Canvas id (необязательно)">
      <UiControl
        v-bind="control"
        :value="draft.canvasId"
        :disabled="busy"
        placeholder="UUID из ide.canvas.list"
        @input="draft.canvasId = ($event.target as HTMLInputElement).value"
      />
    </UiField>
    <UiField v-slot="{ control }" label="блок Canvas (необязательно)">
      <UiControl
        v-bind="control"
        :value="draft.canvasBlockId"
        :disabled="busy"
        placeholder="run"
        @input="draft.canvasBlockId = ($event.target as HTMLInputElement).value"
      />
    </UiField>
  </div>

  <UiField
    v-slot="{ control }"
    :label="isWorkflow ? 'текст запроса (input.prompt, необязательно)' : 'текст запроса'"
  >
    <textarea
      v-bind="control"
      class="text-area"
      :value="draft.prompt"
      :maxlength="AGENT_PRESET_LIMITS.prompt"
      :disabled="busy"
      :rows="isWorkflow ? 4 : 8"
      :placeholder="
        isWorkflow
          ? 'Необязательный текст: попадёт в input.prompt, если поле prompt не задано в форме'
          : 'Что должен сделать агент после нажатия на пресет'
      "
      @input="draft.prompt = ($event.target as HTMLTextAreaElement).value"
    />
    <div class="field-foot">
      <span class="control-hint">
        {{
          isWorkflow
            ? "Можно оставить пустым — workflow запустится с параметрами формы и базового JSON."
            : "Попадает в поле ввода при нажатии на чип. Можно оставить пустым, если задана форма."
        }}
      </span>
      <span class="counter">{{ draft.prompt.length }} / {{ AGENT_PRESET_LIMITS.prompt }}</span>
    </div>
  </UiField>
</template>

<style scoped>
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: var(--sp-3);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.workflow-fields {
  display: grid;
  gap: var(--sp-3);
}
.text-area-mono {
  font-family: var(--mono);
  font-size: var(--fs-xs);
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
</style>
