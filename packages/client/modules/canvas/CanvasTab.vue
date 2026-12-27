<script setup lang="ts">
import { UiMessage } from "../ui/UiMessage/index.ts";
import { ImageModal } from "../ui/ImageModal/index.ts";
import {
  AgentChipPreview,
  chatChipOpenKey,
  provideChatContext,
  useChipActions,
} from "../chat/index.ts";
import CanvasContent from "./CanvasContent.vue";
import { computed, provide, ref, shallowRef, watch } from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { UiLoader } from "../ui/UiLoader/index.ts";
import { useTabReadout } from "../ui/runtime/index.ts";
import { ensureProjectWidgets, widgetProjectKey } from "../widget-runtime/index.ts";

import { canvasRequest, changes, subscribeCanvas } from "./api.ts";
import { useCanvasScope } from "./scope.ts";

const props = defineProps<{
  projectId: string;
  canvasId: string;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const emit = defineEmits<{ title: [title: string] }>();

const doc = shallowRef<CanvasDocument>();
const error = ref("");
const chipError = ref("");
const root = ref<HTMLElement>();
provide(
  widgetProjectKey,
  computed(() => props.projectId),
);
provideChatContext(props.projectId, { executeCommand: props.execute });
const { open: openChipAction, image: chipPreview } = useChipActions(
  () => props.projectId,
  { executeCommand: props.execute },
  (message) => {
    chipError.value = message;
  },
);
const openChip: typeof openChipAction = (chip) => {
  chipError.value = "";
  openChipAction(chip);
};
provide(chatChipOpenKey, openChip);
const canvasScope = useCanvasScope(doc, () => props.projectId);
watch(
  () => [props.projectId, props.canvasId] as const,
  ([project, id], _, cleanup) => {
    doc.value = undefined;
    error.value = "";
    chipError.value = "";
    void ensureProjectWidgets(project);
    let request = 0;
    function receive(event: Event) {
      const data = (event as CustomEvent<CanvasDocument>).detail;
      if (data.id === id && (!doc.value || data.revision >= doc.value.revision)) {
        doc.value = data;
        emit("title", data.title);
        error.value = "";
      }
    }
    function load() {
      const current = ++request;
      canvasRequest(project, id).catch((e) => {
        if (current === request) error.value = e.message;
      });
    }
    changes.addEventListener(project, receive);
    const stop = subscribeCanvas(
      project,
      (change) => change.id === id && change.revision > (doc.value?.revision ?? 0),
      load,
    );
    cleanup(() => {
      request++;
      changes.removeEventListener(project, receive);
      stop();
    });
    load();
  },
  { immediate: true },
);
useTabReadout(() => ({
  text: doc.value ? JSON.stringify(doc.value) : error.value || "Загрузка Canvas…",
}));
const layout = computed(() => {
  const items = doc.value?.blocks ?? [];
  const nested = new Set(items.flatMap((block) => (block.type === "group" ? block.children : [])));
  return {
    blocks: new Map(items.map((item) => [item.id, item])),
    roots: items.filter((item) => !nested.has(item.id)).map((item) => item.id),
  };
});
</script>
<template>
  <article ref="root" class="canvas" :aria-label="doc?.title">
    <UiMessage
      v-if="error || chipError || canvasScope.scriptError.value || canvasScope.saveError.value"
      role="alert"
      tone="danger"
      size="xs"
      flush
      wrap
      >{{
        error || chipError || canvasScope.scriptError.value || canvasScope.saveError.value
      }}</UiMessage
    >
    <CanvasContent
      v-if="doc"
      :key="doc.id"
      :ids="layout.roots"
      :blocks="layout.blocks"
      :doc="doc"
      :project-id="projectId"
      :execute="execute"
      :canvas-scope="canvasScope"
    />
    <UiLoader v-else-if="!error" :padding="4">Загрузка Canvas…</UiLoader>
    <AgentChipPreview :project-id="projectId" :scope="root" />
    <ImageModal
      v-if="chipPreview"
      :src="chipPreview.src"
      :alt="chipPreview.alt"
      @close="chipPreview = undefined"
    />
  </article>
</template>
<style scoped>
.canvas {
  width: 100%;
  max-width: 1020px;
  margin-inline: auto;
  padding: var(--sp-5) clamp(var(--sp-3), 3vw, var(--sp-6));
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--sp-4);
  overflow-wrap: anywhere;
}
@media (max-width: 560px) {
  .canvas {
    padding: var(--sp-3);
    gap: var(--sp-3);
  }
}
</style>
