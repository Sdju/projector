<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiPanel from "../../../../../common/ui/UiPanel.vue";
import { defineAsyncComponent, ref } from "vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import EditorTopbarActions from "./EditorTopbarActions.vue";
import VisualMarkdownEditor from "./VisualMarkdownEditor.vue";
import type { FileScope } from "@ai-projector/core/modules/workspace/index.ts";
const CodeViewer = defineAsyncComponent(() => import("./CodeViewer.vue"));
withDefaults(
  defineProps<{
    projectId: string;
    path: string;
    scope?: FileScope;
    content: string;
    mode: "document" | "source";
    error?: string;
    editable?: boolean;
    line?: number;
    endLine?: number;
    column?: number;
  }>(),
  { editable: true },
);
const emit = defineEmits<{
  change: [content: string];
  mode: [mode: "document" | "source"];
  save: [];
  command: [id: string, args?: unknown];
  open: [path: string];
  ready: [];
}>();
const editorError = ref("");
function focusOut(event: FocusEvent) {
  const editor = event.currentTarget as HTMLElement;
  const target = event.relatedTarget;
  // Floating formatting controls belong to the document too.
  if (target instanceof Node && editor.contains(target)) return;
  emit("save");
}
</script>

<template>
  <UiPanel class="markdown-viewer" aria-label="Документ Markdown" @focusout="focusOut">
    <p v-if="error" class="save-error" role="alert">{{ error }}</p>
    <p v-if="editorError && mode === 'document'" class="save-error" role="alert">
      {{ editorError }} <button @click="emit('mode', 'source')">Открыть исходник</button>
    </p>
    <EditorTopbarActions>
      <UiButton
        shape="icon"
        size="sm"
        :aria-label="mode === 'source' ? 'Показать как документ' : 'Показать исходник'"
        :title="mode === 'source' ? 'Режим документа (WYSIWYG)' : 'Режим исходника (Markdown)'"
        @click="emit('command', 'ide.editor.markdown.toggleSource')"
      >
        <ProjectorIcon name="file-text" v-if="mode === 'source'" aria-hidden="true" />
        <ProjectorIcon name="code-xml" v-else aria-hidden="true" />
      </UiButton>
    </EditorTopbarActions>
    <div class="markdown-body">
      <VisualMarkdownEditor
        :visible="mode === 'document'"
        :path="path"
        :editable="editable !== false"
        :project-id="projectId"
        :scope="scope"
        :content="content"
        @change="emit('change', $event)"
        @open="emit('open', $event)"
        @source="emit('mode', 'source')"
        @command="(id, args) => emit('command', id, args)"
        @error="editorError = $event"
        @ready="emit('ready')"
      />
      <CodeViewer
        v-if="mode === 'source'"
        :path="path"
        :project-id="projectId"
        :content="content"
        :line="line"
        :end-line="endLine"
        :column="column"
        :editable="editable !== false"
        @change="emit('change', $event)"
        @save="emit('save')"
        @ready="emit('ready')"
      />
    </div>
  </UiPanel>
</template>

<style scoped>
.save-error {
  color: var(--err);
  font-size: var(--fs-xs);
  margin: 0;
  padding: 10px var(--sp-4);
  border-bottom: 1px solid var(--line);
}
.save-error button {
  text-decoration: underline;
}
.markdown-body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
</style>
