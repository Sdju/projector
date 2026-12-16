<script setup lang="ts">
import { ref } from "vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import {
  ROLE_LIMITS,
  ROLE_TEMPLATE_VARIABLES,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { RoleDraft } from "../model/role-draft.ts";

defineProps<{ draft: RoleDraft; busy: boolean }>();

const promptEl = ref<HTMLTextAreaElement>();
const TEMPLATE_TOKENS = ROLE_TEMPLATE_VARIABLES.map((name) => `{${name}}`);

function insertToken(token: string, draft: RoleDraft) {
  const el = promptEl.value;
  if (!el) {
    draft.prompt = draft.prompt ? `${draft.prompt}\n${token}` : token;
    return;
  }
  const start = el.selectionStart ?? draft.prompt.length;
  const end = el.selectionEnd ?? start;
  const next = `${draft.prompt.slice(0, start)}${token}${draft.prompt.slice(end)}`;
  draft.prompt = next.slice(0, ROLE_LIMITS.prompt);
  requestAnimationFrame(() => {
    el.focus();
    const pos = Math.min(start + token.length, draft.prompt.length);
    el.setSelectionRange(pos, pos);
  });
}
</script>

<template>
  <UiField v-slot="{ control }" label="промпт роли">
    <textarea
      ref="promptEl"
      v-bind="control"
      class="prompt-area"
      :value="draft.prompt"
      :maxlength="ROLE_LIMITS.prompt"
      :disabled="busy"
      rows="10"
      placeholder="Дополнительные инструкции для этого чата"
      @input="draft.prompt = ($event.target as HTMLTextAreaElement).value"
    />
    <div class="prompt-foot">
      <span class="control-hint">
        {{
          draft.template
            ? "Режим шаблона: промпт собирает системный контекст роли."
            : "Добавляется к системному промпту агента; пустое поле ничего не меняет."
        }}
      </span>
      <span class="counter">{{ draft.prompt.length }} / {{ ROLE_LIMITS.prompt }}</span>
    </div>
  </UiField>

  <label class="choice template">
    <UiControl
      type="checkbox"
      :checked="draft.template"
      :disabled="busy"
      aria-label="Шаблонизировать контекст роли"
      @change="draft.template = ($event.target as HTMLInputElement).checked"
    />
    <span>
      <strong>Шаблонизировать контекст</strong>
      <small>
        Включает подстановки контекста Projector. Без <code>{system}</code> базовый промпт агента не
        добавляется. У внешних агентов доступны <code>{role}</code>, <code>{project}</code> и
        <code>{skills}</code>.
      </small>
    </span>
  </label>

  <div v-if="draft.template" class="token-bar">
    <span class="token-label">Вставить переменную:</span>
    <div class="token-chips">
      <button
        v-for="token in TEMPLATE_TOKENS"
        :key="token"
        type="button"
        class="token-chip"
        :disabled="busy"
        @click="insertToken(token, draft)"
      >
        {{ token }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.prompt-area {
  width: 100%;
  min-height: 180px;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  font: var(--fs-xs) / 1.5 var(--mono);
  resize: vertical;
  box-sizing: border-box;
}
.prompt-area:focus {
  outline: none;
  border-color: var(--line-strong);
}
.prompt-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.counter {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  flex-shrink: 0;
}
.control-hint {
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.choice {
  display: flex;
  gap: var(--sp-2);
  align-items: flex-start;
  cursor: pointer;
}
.choice :deep(input) {
  margin-top: 2px;
}
.choice strong {
  display: block;
  font-weight: 500;
  font-size: var(--fs-xs);
}
.choice small {
  display: block;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.choice code {
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--text);
}
.template {
  padding: var(--sp-1) 0;
}
.token-bar {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.token-label {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.token-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-1);
}
.token-chip {
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-3);
  color: var(--text);
  font: var(--fs-2xs) var(--mono);
  cursor: pointer;
}
.token-chip:hover:not(:disabled) {
  border-color: var(--line-strong);
  background: var(--active);
}
</style>
