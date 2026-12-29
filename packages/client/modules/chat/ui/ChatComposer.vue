<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import ComposerLayout from "./ComposerLayout.vue";
import { computed, nextTick, ref, useId, watch } from "vue";
import type { MessageChip, MessagePart } from "../../agent-core/index.ts";
import AgentInput from "./AgentInput.vue";
import AgentDictation from "./AgentDictation.vue";
import type { ComposerSuggestion } from "../lib/suggestions.ts";
import AgentFormPanel from "./AgentFormPanel.vue";
import AgentWorkClock from "./AgentWorkClock.vue";
import AgentQuote from "./AgentQuote.vue";
import { UiButton } from "../../ui/UiButton/index.ts";
import { useCommandScope } from "../../ui/commands/index.ts";

const draft = defineModel<string>({ required: true });
const parts = defineModel<MessagePart[]>("parts", { default: () => [] });
const props = defineProps<{
  busy: boolean;
  disabled?: boolean;
  mentions?: ComposerSuggestion[];
  placeholder?: string;
  /** When the answer in progress began, for the clock beside the input. */
  startedAt?: number;
  error: string;
  copied: boolean;
  projectId?: string;
  /** The chat log whose selection can be quoted into the draft. */
  quoteRoot?: HTMLElement;
  commands?: { name: string; description?: string }[];
  /** The form the last answer ended with: it takes the place of the text field. */
  form?: string;
  /** A message is being edited: the text field wins over the pending form. */
  editing?: boolean;
  /** Files dragged over the chat: highlight this field, not the whole tab. */
  dropping?: boolean;
}>();
const emit = defineEmits<{
  submit: [];
  stop: [];
  open: [chip: MessageChip];
  fail: [message: string];
  dismiss: [];
  retry: [];
  formSubmit: [text: string, data: unknown, summary: string | undefined, source: string];
}>();
// The answer form is the composer until the user asks for the text field; a new form opens again.
const dismissed = ref("");
watch(
  () => props.form,
  (source, previous) => {
    if (source && source !== previous) dismissed.value = "";
  },
);
// A new answer always offers its form, even when it is the same markup as the previous one.
watch(
  () => props.busy,
  (busy, was) => {
    if (was && !busy) dismissed.value = "";
  },
);
const formOpen = computed(
  () => !!props.form && !props.busy && !props.editing && dismissed.value !== props.form,
);
const activeForm = computed(() => (formOpen.value ? props.form : undefined));
function dismissForm() {
  dismissed.value = props.form ?? "";
}
function restoreForm() {
  if (props.form) dismissed.value = "";
}
function submitForm(text: string, data: unknown, summary?: string) {
  const source = props.form;
  if (!source) return;
  dismissed.value = source;
  emit("formSubmit", text, data, summary, source);
}
const input = ref<InstanceType<typeof AgentInput>>();
const dictation = ref<InstanceType<typeof AgentDictation>>();
const formPanel = ref<InstanceType<typeof AgentFormPanel>>();
const formSubmittable = ref(false);
const filePicker = ref<HTMLInputElement>();
const commands = useCommandScope(`composer:${useId()}`, () => ({
  surface: "agent-chat",
  project: props.projectId ?? null,
}));

async function chooseFiles() {
  if (props.disabled) return;
  dismissForm();
  await nextTick();
  filePicker.value?.click();
}

function filesSelected(event: Event) {
  const picker = event.target as HTMLInputElement;
  const files = [...(picker.files ?? [])];
  picker.value = "";
  if (files.length) void input.value?.attachFiles(files);
}

commands.scope.registerCommand({
  id: "ide.chat.attach",
  palette: false,
  title: "Прикрепить файлы",
  description:
    "Открывает системный выбор файлов и добавляет выбранные вложения в черновик сообщения.",
  enabled: () => !props.disabled && !formOpen.value,
  run: chooseFiles,
});
watch(
  () => formOpen.value,
  (open) => {
    if (!open) formSubmittable.value = false;
  },
);
watch(activeForm, () => (formSubmittable.value = false));
async function submitActive() {
  if (props.disabled) return;
  if (formOpen.value) {
    formPanel.value?.submit();
    return;
  }
  if ((await dictation.value?.beforeSubmit()) === false) return;
  if (!props.disabled) emit("submit");
}
/** Adds chips to the end of the draft; a form gives way to the text field so they are visible. */
async function attach(chips: MessageChip[]) {
  dismissForm();
  await nextTick();
  input.value?.appendChips(chips);
}
/** Adds selected text to the end of the draft; a form gives way to the text field. */
async function appendText(text: string) {
  dismissForm();
  await nextTick();
  input.value?.appendText(text);
}
/** Puts a quote into the draft at the cursor; a form gives way to the text field. */
async function quote(text: string) {
  dismissForm();
  await nextTick();
  input.value?.insertQuote(text);
}
defineExpose({
  focus: () => {
    if (!formOpen.value) input.value?.focus();
  },
  focusEnd: () => {
    input.value?.focus();
    input.value?.end();
  },
  attach,
  appendText,
  quote,
  acceptsDrag: (data: DataTransfer | null) => !!input.value?.acceptsDrag(data),
  dropData: (data: DataTransfer) => !!input.value?.dropData(data),
  beginDrag: () => input.value?.beginDrag(),
  endDrag: () => input.value?.endDrag(),
  showForm: restoreForm,
  hideForm: dismissForm,
});
</script>

<template>
  <ComposerLayout
    :busy="busy"
    :error="error"
    :copied="copied"
    :form-open="formOpen"
    :dropping="dropping"
    :can-submit="
      !disabled &&
      (formOpen
        ? formSubmittable
        : dictation?.phase !== 'transcribing' &&
          (!!draft.trim() || dictation?.phase === 'recording'))
    "
    @submit="submitActive"
    @stop="emit('stop')"
    @dismiss="emit('dismiss')"
    @focusin="dictation?.activate()"
    @keydown="dictation?.keydown"
    @keydown.capture="dictation?.escape"
  >
    <template #before>
      <AgentQuote v-if="quoteRoot" :root="quoteRoot" @quote="quote" />
    </template>
    <template v-if="activeForm" #form>
      <div class="composer-form">
        <div class="composer-form-head">
          <UiButton
            class="form-fold"
            shape="icon"
            size="sm"
            title="Свернуть форму"
            aria-label="Свернуть форму"
            @click="dismissForm"
          >
            <ProjectorIcon name="chevron-down" aria-hidden="true" />
          </UiButton>
        </div>
        <div class="composer-form-body">
          <AgentFormPanel
            ref="formPanel"
            composer
            :source="activeForm"
            :project-id="projectId"
            @submit="submitForm"
            @submittable="formSubmittable = $event"
          />
        </div>
      </div>
    </template>
    <AgentInput
      v-show="!formOpen"
      ref="input"
      v-model="draft"
      v-model:parts="parts"
      :project-id="projectId"
      :commands="commands"
      :mentions="mentions"
      :placeholder="placeholder"
      @submit="submitActive"
      @open="(chip) => emit('open', chip)"
      @fail="(message) => emit('fail', message)"
    />
    <template #controls>
      <template v-if="!formOpen">
        <input
          ref="filePicker"
          class="file-picker"
          type="file"
          multiple
          tabindex="-1"
          aria-hidden="true"
          @change="filesSelected"
        />
        <UiButton
          shape="icon"
          size="sm"
          title="Прикрепить файлы"
          aria-label="Прикрепить файлы"
          :disabled="disabled"
          @click="commands.scope.executeCommand('ide.chat.attach')"
        >
          <ProjectorIcon name="paperclip" aria-hidden="true" />
        </UiButton>
      </template>
      <slot name="controls" />
    </template>
    <template #dictation>
      <AgentDictation v-if="!formOpen" ref="dictation" :project-id="projectId" :input="input" />
    </template>
    <template #form-toggle>
      <UiButton
        v-if="form && !editing"
        shape="icon"
        size="sm"
        class="form-toggle"
        :title="formOpen ? 'Переключиться на текст' : 'Открыть форму ответа'"
        :aria-label="formOpen ? 'Переключиться на текст' : 'Открыть форму ответа'"
        :aria-pressed="formOpen"
        @click="formOpen ? dismissForm() : restoreForm()"
      >
        <ProjectorIcon name="type" v-if="formOpen" aria-hidden="true" />
        <ProjectorIcon name="list-checks" v-else aria-hidden="true" />
      </UiButton>
      <AgentWorkClock v-if="busy && startedAt" :started-at="startedAt" />
    </template>
    <template #status><slot name="status" /></template>
  </ComposerLayout>
</template>

<style scoped>
.file-picker {
  display: none;
}
.composer-form {
  min-width: 0;
  border-bottom: 1px solid var(--line);
}
/* The fold above the scrolling fields collapses the block into the text field. */
.composer-form-head {
  display: flex;
  justify-content: flex-end;
  padding-top: 2px;
}
.composer-form-body {
  display: grid;
  gap: var(--sp-1);
  min-width: 0;
  max-height: min(46vh, 460px);
  overflow: auto;
  padding: 0 0 var(--sp-2);
  scrollbar-width: thin;
}
.composer-form-body :deep(.widget > .ui-card) {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.composer-form-body :deep(.widget) {
  margin: 0;
}
.form-toggle,
.form-fold {
  color: var(--muted);
}
.form-toggle:hover:not(:disabled),
.form-fold:hover:not(:disabled) {
  color: var(--text);
}
</style>
