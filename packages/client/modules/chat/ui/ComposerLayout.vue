<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiInline from "../../../common/ui/UiInline.vue";

const props = defineProps<{
  busy: boolean;
  error: string;
  copied: boolean;
  canSubmit: boolean;
  formOpen?: boolean;
  dropping?: boolean;
}>();
const emit = defineEmits<{ submit: []; stop: []; dismiss: [] }>();

const expanded = ref(false);
const long = computed(() => props.error.length > 160 || props.error.includes("\n"));
watch(
  () => props.error,
  () => (expanded.value = false),
);
</script>

<template>
  <div class="composer-area">
    <div v-if="error" class="chat-error" role="alert">
      <ProjectorIcon name="circle-alert" aria-hidden="true" />
      <p class="chat-error-text" :class="{ clamped: long && !expanded, open: expanded }">
        {{ error }}
      </p>
      <button v-if="long" type="button" class="chat-error-toggle" @click="expanded = !expanded">
        {{ expanded ? "Свернуть" : "Развернуть" }}
      </button>
      <button
        type="button"
        class="chat-error-close"
        title="Скрыть"
        aria-label="Скрыть ошибку"
        @click="emit('dismiss')"
      >
        <ProjectorIcon name="x" aria-hidden="true" />
      </button>
    </div>
    <slot name="before" />
    <form
      class="composer"
      :class="{ working: busy, 'form-mode': formOpen, dropping }"
      @submit.prevent="emit('submit')"
    >
      <div v-if="dropping" class="composer-drop-hint" aria-hidden="true">
        Бросьте файлы или папки — добавим в сообщение
      </div>
      <slot v-if="formOpen" name="form" />
      <slot v-else />
      <UiInline class="composer-footer" justify="normal">
        <slot name="controls" />
        <UiInline class="footer-end" justify="normal">
          <slot name="dictation" />
          <slot name="form-toggle" />
          <slot name="status" />
          <button
            v-if="busy"
            type="button"
            class="send-button stop-button"
            title="Остановить"
            aria-label="Остановить"
            @click="emit('stop')"
          >
            <ProjectorIcon name="square" aria-hidden="true" />
          </button>
          <button
            v-if="!busy || canSubmit"
            type="submit"
            class="send-button"
            :title="formOpen ? 'Отправить форму' : 'Отправить (Enter)'"
            :aria-label="formOpen ? 'Отправить форму' : 'Отправить сообщение'"
            :disabled="!canSubmit"
          >
            <ProjectorIcon name="arrow-up" aria-hidden="true" />
          </button>
        </UiInline>
      </UiInline>
    </form>
    <span class="u-sr-only" role="status">{{ copied ? "Ответ скопирован" : "" }}</span>
  </div>
</template>

<style scoped>
.composer-area {
  width: 100%;
  max-width: calc(var(--chat-width) + 56px);
  margin: 0 auto;
  flex-shrink: 0;
  padding: var(--sp-2) var(--sp-5) var(--sp-4);
  position: relative;
}
.composer {
  position: relative;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
  padding: 2px var(--sp-1) var(--sp-1);
  transition:
    border-color var(--t-fast),
    box-shadow var(--t-fast);
}
.composer.dropping {
  border-color: var(--accent, var(--focus));
  box-shadow: 0 0 0 1px var(--accent, var(--focus));
}
.composer-drop-hint {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  border: 2px dashed var(--accent, currentColor);
  border-radius: inherit;
  background: color-mix(in srgb, var(--bg) 82%, transparent);
  color: var(--text, inherit);
  font-size: 14px;
  text-align: center;
  padding: var(--sp-2);
  pointer-events: none;
}
.composer:focus-within {
  border-color: var(--focus);
}
.composer.form-mode {
  padding: 2px var(--sp-2) var(--sp-1);
}
.composer.form-mode .composer-footer {
  padding: 0 0 0 var(--sp-2);
}
.composer-footer {
  padding: 0 var(--sp-1) 0 var(--sp-3);
  min-height: var(--control-h-sm);
}
.footer-end {
  margin-left: auto;
}
.send-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: var(--r-md);
  color: var(--bg);
  background: var(--text);
  transition: background var(--t-fast);
}
.send-button svg {
  width: 15px;
  height: 15px;
  stroke-width: 2;
}
.send-button:hover:not(:disabled) {
  background: var(--text-2);
}
.send-button:disabled {
  background: var(--bg-4);
  color: var(--muted);
  cursor: default;
}
.stop-button {
  background: var(--text);
}
.stop-button svg {
  width: 10px;
  height: 10px;
  fill: currentColor;
}
.chat-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid color-mix(in srgb, var(--err) 40%, var(--bg-2));
  border-radius: var(--r-lg);
  padding: 10px 12px;
  background: color-mix(in srgb, var(--err) 12%, var(--theme-inset-background, var(--bg-2)));
  color: var(--err);
  font-size: var(--fs-2xs);
  line-height: 1.6;
  margin: 0 0 10px;
  overflow-wrap: anywhere;
}
.chat-error svg {
  width: 14px;
  height: 14px;
  margin-top: 2px;
  flex-shrink: 0;
}
.chat-error-text {
  flex: 1;
  min-width: 0;
  margin: 0;
}
.chat-error-text.clamped {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.chat-error-text.open {
  max-height: 40vh;
  overflow: auto;
}
.chat-error button {
  flex-shrink: 0;
  color: inherit;
  opacity: 0.8;
}
.chat-error button:hover {
  opacity: 1;
}
.chat-error-toggle {
  text-decoration: underline;
  font-size: inherit;
}
.chat-error-close {
  display: grid;
  place-items: center;
}
@container (max-width: 500px) {
  .composer-area {
    padding: var(--sp-2) var(--sp-3) var(--sp-3);
  }
}
</style>
