<script setup lang="ts">
import { shallowRef, ref, watch } from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { useTabReadout } from "../../common/utilities/tab-readout.ts";
import { registeredWidgets } from "../widget-runtime/index.ts";
import { canvasRequest, changes } from "./api.ts";

const props = defineProps<{ projectId: string; canvasId: string }>();
const widgets = registeredWidgets();
const doc = shallowRef<CanvasDocument>();
const error = ref("");
watch(
  () => [props.projectId, props.canvasId] as const,
  ([project, id], _, cleanup) => {
    doc.value = undefined;
    error.value = "";
    let active = true;
    function receive(event: Event) {
      const data = (event as CustomEvent<CanvasDocument>).detail;
      if (data.id === id && (!doc.value || data.revision >= doc.value.revision)) {
        doc.value = data;
        error.value = "";
      }
    }
    function load() {
      canvasRequest(project, id).catch((e) => {
        if (active) error.value = e.message;
      });
    }
    changes.addEventListener(project, receive);
    window.addEventListener("focus", load);
    cleanup(() => {
      active = false;
      changes.removeEventListener(project, receive);
      window.removeEventListener("focus", load);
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
        <span>Canvas · версия {{ doc.revision }}</span>
        <h1>{{ doc.title }}</h1>
      </header>
      <p v-if="!doc.blocks.length">Документ пуст. Попросите агента добавить блоки.</p>
      <template v-for="block in doc.blocks" :key="block.id">
        <p v-if="block.type === 'text'" class="text">{{ block.text }}</p>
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
.text {
  white-space: pre-wrap;
}
section {
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: var(--sp-4);
}
</style>
