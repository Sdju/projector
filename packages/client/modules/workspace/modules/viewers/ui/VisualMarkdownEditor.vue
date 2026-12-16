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

<style scoped>
.visual-markdown :deep(.milkdown) {
  container-type: inline-size;
  background: transparent;
  --crepe-color-background: var(--bg);
  --crepe-color-on-background: var(--text);
  --crepe-color-surface: var(--bg-2);
  --crepe-color-surface-low: var(--bg-3);
  --crepe-color-on-surface: var(--text);
  --crepe-color-on-surface-variant: var(--muted);
  /* Crepe also uses outline for icons, input carets and drag handles. */
  --crepe-color-outline: var(--muted);
  --crepe-color-primary: var(--info);
  --crepe-color-secondary: var(--bg-4);
  --crepe-color-on-secondary: var(--text);
  --crepe-color-hover: var(--bg-3);
  --crepe-color-selected: var(--selection);
  --crepe-color-inline-area: var(--bg-3);
  --crepe-color-inverse: var(--bg-4);
  --crepe-color-on-inverse: var(--text);
  --crepe-color-inline-code: var(--err);
  --crepe-color-error: var(--err);
  --crepe-font-title: var(--sans);
  --crepe-font-default: var(--sans);
  --crepe-font-code: var(--mono);
  --crepe-shadow-1: var(--shadow-popover);
  --crepe-shadow-2: var(--shadow-popover);
  min-height: 100%;
  font-size: var(--fs-md);
}
.visual-markdown :deep(.ProseMirror) {
  max-width: 820px;
  margin: 0 auto;
  min-height: 100%;
  padding: 28px clamp(32px, 4vw, 56px) 80px;
  line-height: 1.8;
  outline: none; /* каретка — собственный virtual cursor Prosemirror */
}
.visual-markdown :deep(.ProseMirror-focused) {
  --prosemirror-virtual-cursor-color: var(--text);
}
.visual-markdown :deep(.prosemirror-virtual-cursor) {
  /* Positioned blocks such as quotes must not paint over the caret. */
  z-index: 1;
}
.visual-markdown :deep(.ProseMirror h1),
.visual-markdown :deep(.ProseMirror h2) {
  padding-bottom: 0.35em;
  border-bottom: 1px solid var(--line);
  font-weight: 650;
  letter-spacing: -0.02em;
}
.visual-markdown :deep(.ProseMirror h1) {
  font-size: var(--fs-xl);
  line-height: 1.35;
}
.visual-markdown :deep(.ProseMirror h2) {
  font-size: var(--fs-lg);
  line-height: 1.4;
}
.visual-markdown :deep(.ProseMirror p) {
  font-size: var(--fs-md);
  line-height: 1.8;
}
.visual-markdown :deep(.ProseMirror a) {
  color: var(--info);
  text-underline-offset: 3px;
}
.visual-markdown :deep(.ProseMirror blockquote) {
  border-left: 3px solid var(--line-strong);
  background: var(--bg-2);
  padding: 4px 20px;
}
.visual-markdown :deep(.ProseMirror img) {
  max-width: 100%;
}
.visual-markdown :deep(.ProseMirror img:not(.ProseMirror-separator, .github-emoji, a img)) {
  cursor: zoom-in;
}
/* Таблица не обязана вмещаться по ширине: колонки получают столько места, сколько нужно тексту
   (слова не рвутся посреди), а широкая таблица прокручивается по горизонтали. */
.visual-markdown :deep(.milkdown-table-block) {
  /* Ручки колонок и строк стоят снаружи таблицы: прокручивается только сама таблица (ниже). */
  position: relative;
  /* Узкая таблица остаётся в колонке текста, широкая растёт вправо до края окна и прокручивается. */
  width: max-content;
  min-width: 100%;
  max-width: max(100%, calc(100% + (100cqw - 100%) / 2 - var(--sp-5)));
}
.visual-markdown :deep(.milkdown-table-block .table-wrapper) {
  /* Линии-ручки внутри абсолютно позиционированы: пусть обрезаются, а не растягивают прокрутку. */
  position: relative;
  overflow-x: auto;
  overflow-y: hidden;
}
.visual-markdown :deep(.milkdown-table-block table) {
  table-layout: auto;
  width: max-content;
  min-width: 100%;
}
.visual-markdown :deep(.milkdown-table-block th),
.visual-markdown :deep(.milkdown-table-block td) {
  min-width: 7em;
  max-width: 34em;
  overflow-wrap: normal;
  word-break: normal;
  vertical-align: top;
}
.visual-markdown :deep(.markdown-html) {
  display: inline-block;
  max-width: 100%;
}
.visual-markdown :deep(.markdown-html p) {
  margin: 0;
}
.visual-markdown :deep(.markdown-html table) {
  table-layout: auto;
  width: 100%;
}
.visual-markdown :deep(.markdown-html th),
.visual-markdown :deep(.markdown-html td) {
  padding: 2px var(--sp-2);
  vertical-align: top;
}
.visual-markdown :deep(img.github-emoji) {
  width: 1.1em;
  height: 1.1em;
  vertical-align: -0.15em;
}
.visual-markdown :deep(input[type="checkbox"]) {
  width: auto;
  accent-color: var(--run);
}
.visual-markdown :deep(.milkdown .milkdown-code-block) {
  margin: var(--sp-3) 0;
  padding: 0;
  /* Без overflow: hidden — иначе список языка (.language-picker) режется границей блока. */
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-sunken));
  transition: border-color var(--t-fast);
}
.visual-markdown :deep(.milkdown-code-block:has(.mermaid-diagram) .codemirror-host),
.visual-markdown :deep(.milkdown-code-block:has(.mermaid-diagram) .preview-toggle-button),
.visual-markdown :deep(.milkdown-code-block:has(.mermaid-diagram) .preview-divider),
.visual-markdown :deep(.milkdown-code-block:has(.mermaid-diagram) .preview-label) {
  display: none;
}
.visual-markdown :deep(.milkdown .milkdown-code-block:hover) {
  border-color: var(--line-strong);
}
.visual-markdown :deep(.milkdown .milkdown-code-block.selected) {
  border-color: var(--info);
  outline: none;
}
/* Шапка блока: язык слева, копирование справа; видна всегда, а не только по наведению. */
.visual-markdown :deep(.milkdown-code-block .tools) {
  min-height: 32px;
  padding: 0 var(--sp-2) 0 var(--sp-1);
  border-bottom: 1px solid var(--line);
  border-radius: var(--r-md) var(--r-md) 0 0;
  background: var(--theme-inset-background, var(--bg-2));
}
.visual-markdown :deep(.milkdown-code-block .cm-editor) {
  border-radius: 0 0 var(--r-md) var(--r-md);
}
.visual-markdown :deep(.milkdown-code-block .tools .language-button) {
  margin: 0;
  padding: 2px var(--sp-1) 2px var(--sp-2);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
  font-weight: 500;
  letter-spacing: var(--track-label);
  text-transform: lowercase;
  opacity: 1;
}
.visual-markdown :deep(.milkdown-code-block .tools .language-button:hover) {
  background: var(--hover);
  color: var(--text);
}
.visual-markdown :deep(.milkdown-code-block .tools .tools-button-group button) {
  padding: 2px var(--sp-2);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font: var(--fs-2xs) var(--sans);
  opacity: 0;
  transition:
    opacity var(--t-fast),
    background var(--t-fast),
    color var(--t-fast);
}
.visual-markdown :deep(.milkdown-code-block .tools .tools-button-group button svg) {
  fill: currentColor;
}
.visual-markdown :deep(.milkdown-code-block .tools .tools-button-group button:hover),
.visual-markdown :deep(.milkdown-code-block .tools .tools-button-group button:focus-visible) {
  background: var(--hover);
  color: var(--text);
  opacity: 1;
}
.visual-markdown :deep(.milkdown-code-block:hover .tools-button-group > button),
.visual-markdown :deep(.milkdown-code-block:focus-within .tools-button-group > button) {
  opacity: 1;
}
.visual-markdown :deep(.milkdown-code-block .cm-editor),
.visual-markdown :deep(.milkdown-code-block .cm-gutters) {
  background: transparent;
}
.visual-markdown :deep(.milkdown-code-block .list-wrapper) {
  z-index: var(--z-popover);
}
.visual-markdown :deep(.milkdown-code-block .cm-scroller) {
  padding: var(--sp-2) 0;
  line-height: 1.6;
}
.visual-markdown :deep(.milkdown-code-block .cm-content) {
  font: var(--fs-sm) var(--mono);
}
/* Read-only documents keep the code, not the editing chrome: no language picker or line numbers. */
.visual-markdown.readonly :deep(.milkdown-code-block .tools .language-button),
.visual-markdown.readonly :deep(.milkdown-code-block .cm-gutters) {
  display: none;
}
.visual-markdown.compact.readonly :deep(.milkdown-code-block .tools) {
  display: none;
}
.visual-markdown.readonly :deep(.milkdown-code-block .cm-content) {
  padding-left: var(--sp-3);
}
.visual-markdown :deep(.milkdown-code-block .cm-gutters) {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.visual-markdown :deep(.milkdown-code-block .cm-activeLine),
.visual-markdown :deep(.milkdown-code-block .cm-activeLineGutter) {
  background: var(--hover);
}
.visual-markdown :deep(.milkdown-code-block .cm-selectionBackground) {
  background: var(--selection);
}
.visual-markdown :deep(.ProseMirror :not(pre) > code) {
  padding: 1px 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-2));
  color: var(--text);
  font: 0.9em var(--mono);
}
/* Встроенный readonly-блок: без полей документа, высота по содержимому. */
.visual-markdown.compact {
  height: auto;
  overflow: visible;
}
.visual-markdown.compact .visual-markdown-root {
  min-height: 0;
}
.visual-markdown.compact :deep(.milkdown) {
  min-height: 0;
  font-size: var(--fs-sm);
}
.visual-markdown.compact :deep(.ProseMirror) {
  max-width: none;
  margin: 0;
  min-height: 0;
  padding: 0;
  line-height: 1.6;
}
.visual-markdown.compact :deep(.ProseMirror h1),
.visual-markdown.compact :deep(.ProseMirror h2) {
  padding-bottom: 0;
  border-bottom: 0;
  font-size: var(--fs-md);
}
.visual-markdown.compact :deep(.ProseMirror p) {
  font-size: inherit;
  line-height: 1.6;
}
@media (max-width: 700px), (max-width: 1050px) and (max-height: 500px) and (pointer: coarse) {
  .visual-markdown :deep(.ProseMirror) {
    padding: var(--sp-4) var(--sp-4) var(--sp-6);
  }
  .visual-markdown :deep(.ProseMirror > :first-child) {
    margin-top: 0;
  }
  .visual-markdown :deep(.ProseMirror blockquote) {
    padding-inline: var(--sp-3);
  }
}
</style>
