<script setup lang="ts">
import {
  getCurrentInstance,
  h,
  inject,
  nextTick,
  onBeforeUnmount,
  ref,
  render as renderVNode,
  shallowRef,
  watch,
} from "vue";
import { createMarkdownStream } from "../lib/markdown-stream.ts";
import { renderChatMarkdown } from "../lib/markdown.ts";
import { parseChatLink } from "../lib/chat-links.ts";
import { chatImageSource } from "../lib/image-source.ts";
import { chatProjectKey, chatImageTurnKey } from "../model/image-context.ts";
import { chatLinkActionsKey } from "../model/chat-link-actions.ts";
import { openExternalLink } from "../../../common/utilities/open-external-link.ts";
import { ContextMenu } from "../../ui/ContextMenu/index.ts";
import type { ContextMenuItem } from "../../ui/ContextMenu/index.ts";
import { ImageModal } from "../../ui/ImageModal/index.ts";
import { MermaidModal, createMermaidBlock, type MermaidBlock } from "../../markdown/index.ts";
import CodeCopyButton from "./CodeCopyButton.vue";

/**
 * A markdown text that grows: closed blocks stay as they were, only the last one is redone. While
 * the text streams, a render that took long (a big open code block) is followed by a pause three
 * times as long, so rendering never takes more than a quarter of the main thread.
 */
const props = defineProps<{ text: string; streaming?: boolean; images?: Record<string, string> }>();
const turnId = inject(chatImageTurnKey, undefined);
const projectId = inject(chatProjectKey, "");
const linkActions = inject(chatLinkActionsKey, undefined);
const stream = createMarkdownStream((markdown) =>
  renderChatMarkdown(markdown, {
    resolveImage: (src) =>
      props.images && Object.hasOwn(props.images, src)
        ? props.images[src]
        : chatImageSource(src, projectId, turnId?.()),
  }),
);
const appContext = getCurrentInstance()?.appContext ?? null;
const root = ref<HTMLElement>();
const blocks = shallowRef(stream.update(props.text));
const preview = ref<{ src: string; alt: string }>();
const mermaidPreview = ref<string>();
const diagrams = new Set<MermaidBlock>();
const codeCopyHosts = new Set<HTMLElement>();
const linkMenu = ref<InstanceType<typeof ContextMenu>>();
const linkMenuItems = ref<ContextMenuItem[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;
let pausedUntil = 0;

function render() {
  clearTimeout(timer);
  timer = undefined;
  const started = performance.now();
  blocks.value = stream.update(props.text);
  const now = performance.now();
  pausedUntil = now + (now - started) * 3;
}
watch(
  () => [props.text, props.streaming] as const,
  ([, streaming]) => {
    const wait = pausedUntil - performance.now();
    if (!streaming || wait <= 0) render();
    else timer ??= setTimeout(render, wait);
  },
);
function destroyDiagrams() {
  for (const diagram of diagrams) diagram.destroy();
  diagrams.clear();
}
/** Markdown keeps the newline before the closing fence; a trailing one is not part of the code. */
function codeSource(pre: HTMLElement): string {
  return pre.querySelector(":scope > code")?.textContent?.replace(/\n$/, "") ?? "";
}
function destroyCodeCopy(all = false) {
  for (const host of codeCopyHosts) {
    if (!all && host.isConnected) continue;
    renderVNode(null, host);
    codeCopyHosts.delete(host);
  }
}
/** Mounts our own Vue copy buttons after sanitization so they stay outside v-html and DOMPurify. */
function mountCodeCopy() {
  destroyCodeCopy();
  for (const pre of root.value?.querySelectorAll<HTMLElement>("pre") ?? []) {
    if (pre.closest(".md-code, .mermaid-diagram") || !pre.querySelector(":scope > code")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "md-code";
    const host = document.createElement("span");
    host.className = "md-code-copy-host";
    pre.before(wrapper);
    wrapper.append(host, pre);
    const vnode = h(CodeCopyButton, { source: () => codeSource(pre) });
    vnode.appContext = appContext;
    renderVNode(vnode, host);
    codeCopyHosts.add(host);
  }
}
watch(
  blocks,
  async () => {
    destroyDiagrams();
    await nextTick();
    for (const placeholder of root.value?.querySelectorAll<HTMLElement>(".md-mermaid") ?? []) {
      const source = placeholder.textContent ?? "";
      const diagram = createMermaidBlock(source, { expand: () => (mermaidPreview.value = source) });
      diagrams.add(diagram);
      placeholder.replaceWith(diagram.element);
    }
    mountCodeCopy();
  },
  { flush: "post", immediate: true },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  destroyDiagrams();
  destroyCodeCopy(true);
});

/** A click on a picture opens the modal viewer; a picture inside a link keeps the link's job. */
function openImage(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;
  const image = event.target.closest(".md img");
  if (!(image instanceof HTMLImageElement) || image.closest("a")) return;
  const src = image.currentSrc || image.src;
  if (!src) return;
  event.preventDefault();
  preview.value = { src, alt: image.alt };
}
// A source that failed to load leaves a link with its alt text instead of a broken icon.
function replaceBrokenImage(event: Event) {
  if (!(event.target instanceof HTMLImageElement)) return;
  const image = event.target;
  const src = image.currentSrc || image.src;
  const link = document.createElement("a");
  link.className = "md-image-text";
  link.textContent = image.alt || "Изображение";
  if (src) link.href = src;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  image.replaceWith(link);
}

function linkAt(target: EventTarget | null): HTMLAnchorElement | undefined {
  if (!(target instanceof Element)) return;
  return target.closest<HTMLAnchorElement>(".md a[href], .md a[data-chat-file]") ?? undefined;
}

/** The markdown target: the sanitizer may have removed `href`, but the file path stays in data. */
function linkHref(anchor: HTMLAnchorElement): string {
  return anchor.dataset.chatFile || anchor.getAttribute("href") || "";
}

/** A click on a file link opens the file; web links keep the browser's new-tab action. */
function followLink(event: MouseEvent) {
  if (event.button !== 0 || event.defaultPrevented) return;
  const anchor = linkAt(event.target);
  if (!anchor) return;
  const link = parseChatLink(linkHref(anchor));
  if (link.kind !== "file") return;
  event.preventDefault();
  if (linkActions) void linkActions.openFile(link, anchor);
}

function handleClick(event: MouseEvent) {
  openImage(event);
  followLink(event);
}

function menuItems(link: ReturnType<typeof parseChatLink>, source: Element): ContextMenuItem[] {
  if (link.kind === "web")
    return [
      {
        id: "link.open",
        label: "Открыть в новой вкладке",
        icon: "external-link",
        run: () => openExternalLink(link.href),
      },
      {
        id: "link.copyAddress",
        label: "Копировать адрес ссылки",
        icon: "copy",
        run: () => void linkActions?.copyAddress(link.href, source),
      },
    ];
  if (link.kind !== "file") return [];
  const items: ContextMenuItem[] = [
    {
      id: "link.openFile",
      label: "Открыть файл",
      icon: "file-text",
      run: () => void linkActions?.openFile(link, source),
    },
    {
      id: "link.copyAbsolute",
      label: "Копировать абсолютный путь",
      icon: "copy",
      separator: true,
      run: () => void linkActions?.copyAbsolute(link, source),
    },
  ];
  if (!link.external)
    items.push({
      id: "link.copyRelative",
      label: "Копировать относительный путь",
      icon: "copy",
      run: () => void linkActions?.copyRelative(link, source),
    });
  return items;
}

/** A right click on a link offers its actions; the browser menu is left to everything else. */
function openLinkMenu(event: MouseEvent) {
  const anchor = linkAt(event.target);
  if (!anchor) return;
  const link = parseChatLink(linkHref(anchor));
  const items = menuItems(link, anchor);
  if (!items.length) return;
  event.preventDefault();
  linkMenuItems.value = items;
  void nextTick(() => linkMenu.value?.open(event, anchor));
}
</script>

<template>
  <div
    ref="root"
    class="md"
    :data-streaming="streaming ? 'true' : 'false'"
    @click="handleClick"
    @contextmenu="openLinkMenu"
    @error.capture="replaceBrokenImage"
  >
    <div
      v-for="block in blocks"
      :key="block.key"
      class="md-block"
      data-md-block
      v-html="block.html"
    />
  </div>
  <ImageModal v-if="preview" :src="preview.src" :alt="preview.alt" @close="preview = undefined" />
  <MermaidModal
    v-if="mermaidPreview !== undefined"
    :source="mermaidPreview"
    @close="mermaidPreview = undefined"
  />
  <ContextMenu v-if="linkMenuItems.length" ref="linkMenu" :items="linkMenuItems" label="Ссылка" />
</template>

<style scoped>
/* The blocks are only the unit of rendering: their content lays out as direct children of `.md`. */
.md-block {
  display: contents;
}
/* The sanitizer may drop href from a Windows path: the link still opens on click. */
.md :deep(a[data-chat-file]) {
  cursor: pointer;
}
</style>
