<script setup lang="ts">
import CanvasTextEditor from "./CanvasTextEditor.vue";
import UiButton from "../../common/ui/UiButton.vue";
import { shallowRef, ref, watch } from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { useTabReadout } from "../../common/utilities/tab-readout.ts";
import { registeredWidgets } from "../widget-runtime/index.ts";
import { canvasRequest, changes, subscribeCanvas } from "./api.ts";

const props = defineProps<{
  projectId: string;
  canvasId: string;
  execute: (id: string, args: unknown) => Promise<unknown>;
}>();
const emit = defineEmits<{ title: [title: string] }>();
const widgets = registeredWidgets();
const doc = shallowRef<CanvasDocument>();
const error = ref("");
watch(
  () => [props.projectId, props.canvasId] as const,
  ([project, id], _, cleanup) => {
    doc.value = undefined;
    error.value = "";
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
</script>
<template>
  <article class="canvas">
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="doc">
      <header>
        <span>Canvas · версия {{ doc.revision }}{{ doc.archived ? " · В архиве" : "" }}</span>
        <h1>{{ doc.title }}</h1>
      </header>
      <p v-if="!doc.blocks.length && !doc.archived">
        Добавьте текст или попросите агента собрать документ из блоков.
      </p>
      <CanvasTextEditor
        :key="doc.id"
        :doc="doc"
        :project-id="projectId"
        :execute="execute"
        v-slot="{ edit, editing }"
      >
        <template v-for="block in doc.blocks" :key="block.id">
          <div v-if="block.type === 'text'" class="text-row">
            <p class="text">{{ block.text }}</p>
            <UiButton
              v-if="!doc.archived && !editing"
              size="sm"
              appearance="quiet"
              data-command="ide.canvas.text.edit"
              @click="edit(block.id)"
              >Изменить</UiButton
            >
          </div>
          <section v-else>
            <component
              v-if="block.type === 'stat'"
              :is="widgets.Stat"
              :label="block.label"
              :value="block.value"
              :delta="block.delta"
              :hint="block.hint"
            />
            <component
              v-else-if="block.type === 'bars'"
              :is="widgets.Bars"
              :items="block.items"
              :unit="block.unit"
            />
            <component v-else :is="widgets.Steps" :items="block.items" />
          </section>
        </template>
      </CanvasTextEditor>
    </template>
    <p v-else-if="!error">Загрузка Canvas…</p>
  </article>
</template>
<style scoped>
.canvas {
  max-width: 800px;
  margin: auto;
  padding: clamp(14px, 4%, 40px);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-4);
  overflow-wrap: anywhere;
}
header span {
  font-size: var(--fs-xs);
  color: var(--muted);
}
h1 {
  font-size: 1.5em;
  margin: var(--sp-2) 0 0;
}
p {
  margin: 0;
  line-height: 1.6;
}
.text-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-2);
}
.text {
  white-space: pre-wrap;
}
section {
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: var(--sp-4);
}
</style>
