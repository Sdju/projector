<script setup lang="ts">
import { inject } from "vue";
import { commandHostKey } from "../commands/index.ts";
import { UiButton } from "../UiButton/index.ts";
const props = defineProps<{ binding: { id: string; blockId: string }; projectId?: string }>();
const host = inject(commandHostKey, null);
const command = "ide.canvas.open";
async function open() {
  try {
    await host?.executeCommand?.(
      command,
      { canvasId: props.binding.id, blockId: props.binding.blockId },
      { scope: "editor:" + props.projectId },
    );
  } catch (error) {
    host?.reportError(error, { command });
  }
}
</script>
<template>
  <UiButton
    v-if="host?.executeCommand"
    type="button"
    size="sm"
    :data-command="command"
    @click.stop="open"
    >Перейти к задаче на Canvas</UiButton
  >
  <span v-else>Откройте Canvas задачи в проекте</span>
</template>
