<script setup lang="ts">
import { computed, inject, ref } from "vue";
import type { MessageChip, MessagePart } from "../../agent-core/index.ts";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiMessage } from "../../ui/UiMessage/index.ts";
import { chatDropHandlers } from "../lib/chat-drop.ts";
import { chatChipOpenKey } from "../model/use-chip-actions.ts";
import AgentDictation from "./AgentDictation.vue";
import AgentInput from "./AgentInput.vue";

const draft = defineModel<string>({ required: true });
const parts = defineModel<MessagePart[]>("parts", { default: () => [] });
const props = withDefaults(
  defineProps<{
    projectId?: string;
    placeholder?: string;
    disabled?: boolean;
    multiline?: boolean;
    submitOnEnter?: boolean;
    rows?: number;
    name?: string;
    ariaLabel?: string;
    ariaLabelledby?: string;
    ariaDescribedby?: string;
    ariaRequired?: boolean;
    showAttach?: boolean;
    showDictation?: boolean;
    /** Run `beforeSubmit()` before emitting `submit`; disable when an enclosing form owns it. */
    prepareOnSubmit?: boolean;
  }>(),
  {
    multiline: true,
    submitOnEnter: false,
    showAttach: true,
    showDictation: true,
    prepareOnSubmit: true,
  },
);
const emit = defineEmits<{ submit: []; open: [chip: MessageChip]; fail: [message: string] }>();

const input = ref<InstanceType<typeof AgentInput>>();
const dictation = ref<InstanceType<typeof AgentDictation>>();
const fileInput = ref<HTMLInputElement>();
const uploadError = ref("");
const openInjected = inject(chatChipOpenKey, undefined);
const drop = chatDropHandlers(() => (props.disabled ? undefined : input.value));

const styleVars = computed(() =>
  props.multiline
    ? { "--agent-input-min-h": `${Math.max(2, Math.min(12, props.rows ?? 3)) * 22 + 12}px` }
    : undefined,
);

function pickFiles(event: Event) {
  const target = event.target as HTMLInputElement;
  const files = [...(target.files ?? [])];
  target.value = "";
  if (!files.length || props.disabled) return;
  uploadError.value = "";
  void input.value?.attachFiles(files);
}

async function beforeSubmit(): Promise<boolean> {
  return (await dictation.value?.beforeSubmit()) !== false;
}

async function handleSubmit() {
  if (props.disabled) return;
  if (props.prepareOnSubmit && !(await beforeSubmit())) return;
  emit("submit");
}

defineExpose({
  focus: () => input.value?.focus(),
  end: () => input.value?.end(),
  attachFiles: (files: File[]) => input.value?.attachFiles(files),
  beforeSubmit,
});
</script>

<template>
  <div
    class="rich-input"
    :class="{ multiline, single: !multiline, disabled, dropping: drop.over.value }"
    :style="styleVars"
    :data-field-name="name || undefined"
    @dragenter="drop.dragenter"
    @dragover="drop.dragover"
    @dragleave="drop.dragleave"
    @drop="drop.drop"
    @focusin="dictation?.activate()"
    @keydown="dictation?.keydown"
    @keydown.capture="dictation?.escape"
  >
    <div v-if="drop.over.value" class="drop-hint" aria-hidden="true">
      Бросьте файлы или изображения
    </div>
    <div class="rich-input-body">
      <AgentInput
        ref="input"
        v-model="draft"
        v-model:parts="parts"
        class="rich-input-editor"
        variant="field"
        :project-id="projectId"
        :placeholder="placeholder ?? ''"
        :disabled="disabled"
        :multiline="multiline"
        :submit-on-enter="submitOnEnter"
        :aria-label="ariaLabel"
        :aria-labelledby="ariaLabelledby"
        :aria-describedby="ariaDescribedby"
        :aria-required="ariaRequired"
        @submit="handleSubmit"
        @open="(chip) => (openInjected?.(chip), emit('open', chip))"
        @fail="(msg) => ((uploadError = msg), emit('fail', msg))"
      />
      <div v-if="showAttach || showDictation || $slots.actions" class="rich-input-tools">
        <input
          v-if="showAttach"
          ref="fileInput"
          type="file"
          multiple
          class="u-sr-only"
          tabindex="-1"
          aria-hidden="true"
          @change="pickFiles"
        />
        <UiButton
          v-if="showAttach"
          type="button"
          shape="icon"
          size="sm"
          class="tool-button"
          :disabled="disabled"
          title="Прикрепить файл или изображение (можно также вставить или перетащить)"
          aria-label="Прикрепить файл или изображение"
          @click="!disabled && fileInput?.click()"
        >
          <ProjectorIcon name="paperclip" aria-hidden="true" />
        </UiButton>
        <AgentDictation
          v-if="showDictation && !disabled"
          ref="dictation"
          compact
          :project-id="projectId"
          :input="input"
        />
        <slot name="actions" :before-submit="beforeSubmit" />
      </div>
    </div>
    <div v-if="uploadError" class="rich-input-error" role="alert">
      <UiMessage as="span" tone="danger" size="2xs" flush wrap>{{ uploadError }}</UiMessage>
      <UiButton shape="icon" size="sm" aria-label="Скрыть ошибку" @click="uploadError = ''">
        <ProjectorIcon name="x" aria-hidden="true" />
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.rich-input {
  position: relative;
  min-width: 0;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-md);
  background: var(--theme-raised-background, var(--bg-3));
  color: var(--text);
  transition:
    border-color var(--t-fast),
    box-shadow var(--t-fast);
}
.rich-input.multiline {
  border-radius: var(--r-lg);
}
.rich-input:focus-within:not(.disabled) {
  border-color: var(--focus);
}
.rich-input.dropping {
  border-color: var(--accent, var(--focus));
  box-shadow: 0 0 0 1px var(--accent, var(--focus));
}
.rich-input.disabled {
  cursor: not-allowed;
}
.drop-hint {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  border: 2px dashed var(--accent, currentColor);
  border-radius: inherit;
  background: color-mix(in srgb, var(--bg) 84%, transparent);
  font-size: var(--fs-xs);
  text-align: center;
  padding: var(--sp-1) var(--sp-2);
  pointer-events: none;
}
.rich-input-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}
.rich-input.single .rich-input-body {
  display: flex;
  align-items: center;
  gap: 2px;
}
.rich-input-editor {
  flex: 1;
  min-width: 0;
}
.rich-input-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--sp-1);
  padding: 2px var(--sp-1) var(--sp-1);
  flex-shrink: 0;
}
.rich-input.single .rich-input-tools {
  padding: 2px 3px 2px 0;
}
.tool-button {
  color: var(--muted);
}
.tool-button:hover:not(:disabled) {
  color: var(--text);
}
.rich-input-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: 2px 4px 2px 8px;
  border-top: 1px solid color-mix(in srgb, var(--err) 35%, var(--line));
}
</style>
