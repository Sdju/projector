<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useId, useTemplateRef, watch } from "vue";
import type { FileScope } from "@ai-projector/core/modules/workspace/index.ts";
import ImageModal from "../../../../../common/ui/ImageModal.vue";
import UiLoader from "../../../../../common/ui/UiLoader.vue";
import { commandArgs, commandHostKey } from "../../../../../common/utilities/commands.ts";
import { MermaidModal } from "../../../../markdown/index.ts";
import MarkdownFrontmatter from "./MarkdownFrontmatter.vue";
import { useVisualMarkdownEditor } from "../lib/visual-markdown-editor.ts";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/classic.css";

const props = withDefaults(
  defineProps<{
    content: string;
    path: string;
    projectId: string;
    scope?: FileScope;
    editable?: boolean;
    visible?: boolean;
    /** Без полей документа: рендер встроенного блока (issue, комментарий). */
    compact?: boolean;
  }>(),
  { editable: true, visible: true, compact: false },
);
const emit = defineEmits<{
  change: [content: string];
  open: [path: string];
  error: [message: string];
  source: [];
  ready: [];
  command: [id: string, args?: unknown];
}>();
const root = useTemplateRef<HTMLElement>("root");
const imagePreview = ref<{ src: string; alt: string }>();
const imageSelector = ".ProseMirror img:not(.ProseMirror-separator, .github-emoji, a img)";
const imageCommand = "ide.editor.markdown.image.preview";
const commandHost = inject(commandHostKey, undefined);
const scopeId = `markdown:${useId()}`;
const commandScope = commandHost?.createScope(scopeId, () => ({
  surface: "markdown",
  projectId: props.projectId,
  path: props.path,
}));
onBeforeUnmount(() => commandScope?.dispose());

function documentImages() {
  return Array.from(root.value?.querySelectorAll<HTMLImageElement>(imageSelector) ?? []);
}

function showImage(image: HTMLImageElement) {
  imagePreview.value = { src: image.currentSrc, alt: image.alt };
}

commandScope?.registerCommand({
  id: imageCommand,
  title: "Раскрыть изображение в Markdown",
  description: "Открывает изображение из визуального Markdown-документа в просмотрщике с зумом.",
  arguments: { index: "Номер изображения вне ссылки, начиная с 1" },
  palette: false,
  enabled: () => props.visible && (root.value?.checkVisibility() ?? false),
  run: (value) => {
    const { index } = commandArgs(value);
    if (typeof index !== "number" || !Number.isInteger(index) || index < 1)
      throw new Error("Укажите номер изображения от 1");
    const image = documentImages()[index - 1];
    if (!image?.currentSrc || !image.naturalWidth) throw new Error("Изображение недоступно");
    showImage(image);
  },
});

watch(
  () => props.visible,
  (visible) => {
    if (!visible) imagePreview.value = undefined;
  },
);

const { mermaidPreview, loading, frontmatter, applyFrontmatter, linkMouseDown, editorClick } =
  useVisualMarkdownEditor(
    props,
    computed(() => root.value ?? undefined),
    {
      onChange: (value) => emit("change", value),
      onOpen: (path) => emit("open", path),
      onError: (message) => emit("error", message),
      onSource: () => emit("source"),
      onReady: () => emit("ready"),
      onCommand: (id, args) => emit("command", id, args),
    },
  );

function handleClick(event: MouseEvent) {
  const image = event.target;
  if (
    !event.defaultPrevented &&
    event.button === 0 &&
    image instanceof HTMLImageElement &&
    image.matches(imageSelector) &&
    image.currentSrc &&
    image.naturalWidth
  ) {
    const index = documentImages().indexOf(image);
    if (index !== -1) {
      event.preventDefault();
      if (commandHost && commandScope) {
        commandScope.activate();
        void commandScope
          .executeCommand(imageCommand, { index: index + 1 })
          .catch(commandHost.reportError);
      } else showImage(image);
      return;
    }
  }
  editorClick(event);
}
</script>

<template>
  <div
    v-show="visible"
    class="visual-markdown"
    :class="{ compact, readonly: !editable }"
    @mousedown.capture="linkMouseDown"
    @click.capture="handleClick"
  >
    <UiLoader v-if="loading" class="editor-loading">Открываю документ…</UiLoader>
    <MarkdownFrontmatter
      v-if="frontmatter"
      :frontmatter="frontmatter"
      :editable="editable"
      @change="applyFrontmatter"
      @source="emit('source')"
    />
    <div ref="root" class="visual-markdown-root" />
  </div>
  <ImageModal
    v-if="imagePreview"
    :src="imagePreview.src"
    :alt="imagePreview.alt"
    @close="imagePreview = undefined"
  />
  <MermaidModal
    v-if="mermaidPreview !== undefined"
    :source="mermaidPreview"
    @close="mermaidPreview = undefined"
  />
</template>

<style scoped>
.visual-markdown {
  min-height: 0;
  min-width: 0;
  height: 100%;
  overflow: auto;
}
.editor-loading {
  color: var(--muted);
  padding: var(--sp-4) var(--sp-5);
  font-size: var(--fs-xs);
}
.visual-markdown-root {
  min-height: 100%;
}
</style>

<style scoped src="./visual-markdown-surface.css"></style>
