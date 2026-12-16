<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import type { TerminalSession } from "@ai-projector/core/modules/terminal/index.ts";
import type { TerminalClipboardFailure } from "../lib/clipboard.ts";

defineProps<{
  session: TerminalSession;
  statusText: string;
  error: string;
  clipboardFailure: TerminalClipboardFailure | undefined;
  clipboardBusy: boolean;
  clipboardErrorText: string;
}>();
const emit = defineEmits<{ openPort: [port: number]; retryPaste: [] }>();
</script>

<template>
  <div v-if="session.ports?.length && session.status === 'running'" class="environment-ports">
    <button
      v-for="port in session.ports"
      :key="port.container"
      :title="port.url"
      @click="emit('openPort', port.container)"
    >
      {{ port.container }} ↗
    </button>
  </div>
  <p v-if="statusText" class="status" role="status">{{ statusText }}</p>
  <p v-if="error" class="error" role="alert">{{ error }}</p>
  <div v-if="clipboardFailure" class="error clipboard-error" role="alert">
    <span>{{ clipboardErrorText }}</span>
    <UiButton
      v-if="clipboardFailure !== 'unsupported'"
      size="sm"
      :busy="clipboardBusy"
      @click="emit('retryPaste')"
    >
      {{ clipboardFailure === "denied" ? "Повторить вставку" : "Разрешить вставку" }}
    </UiButton>
  </div>
</template>

<style scoped>
.environment-ports {
  display: flex;
  gap: var(--sp-3);
  padding: var(--sp-2);
  font: var(--fs-xs) var(--mono);
  color: var(--muted);
}
.status {
  margin: 0;
  padding: 4px 12px;
  font-size: var(--fs-2xs);
  color: var(--faint);
}
.error {
  margin: 0;
  padding: 10px 12px;
  color: var(--err);
  font-size: var(--fs-xs);
}
.clipboard-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
</style>
