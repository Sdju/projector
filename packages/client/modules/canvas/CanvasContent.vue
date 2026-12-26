<script setup lang="ts">
import { computed } from "vue";
import type { CanvasBlock, CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { registeredWidgets } from "../widget-runtime/index.ts";
import { AgentMarkdown } from "../chat/index.ts";
import CanvasAction from "./CanvasAction.vue";
import CanvasView from "./CanvasView.vue";
import type { CanvasScope } from "./scope.ts";

const props = defineProps<{
  ids: string[];
  blocks: Map<string, CanvasBlock>;
  doc: CanvasDocument;
  projectId: string;
  execute: (id: string, args: unknown) => Promise<unknown>;
  canvasScope?: CanvasScope;
}>();
const widgets = registeredWidgets();
const items = computed(() => props.ids.map((id) => props.blocks.get(id)!));
const containers = { card: widgets.Card, columns: widgets.Columns, row: widgets.Row, stack: "div" };
</script>
<template>
  <template v-for="block in items" :key="block.id">
    <h2 v-if="block.type === 'heading'">{{ block.text }}</h2>
    <p v-else-if="block.type === 'text'">{{ block.text }}</p>
    <AgentMarkdown
      v-else-if="block.type === 'markdown'"
      :key="JSON.stringify(block.images)"
      :text="block.text"
      :images="block.images"
    />
    <CanvasView
      v-else-if="block.type === 'view'"
      :block="block"
      :doc="doc"
      :project-id="projectId"
      :canvas-scope="canvasScope"
    />
    <component
      v-else-if="block.type === 'group'"
      :is="containers[block.layout]"
      v-bind="
        block.layout === 'card'
          ? { title: block.title, hint: block.hint }
          : block.layout === 'columns'
            ? { cols: block.cols }
            : block.layout === 'stack'
              ? { class: 'stack' }
              : {}
      "
    >
      <CanvasContent v-bind="props" :ids="block.children" />
    </component>
    <CanvasAction
      v-else-if="block.type === 'workflow' || block.type === 'agent'"
      :key="
        block.type === 'agent'
          ? JSON.stringify([block.type, block.id, block.fields, block.target])
          : JSON.stringify(block)
      "
      :block="block"
      :project-id="projectId"
      :doc="doc"
      :execute="execute"
    />
    <component
      v-else-if="block.type === 'stat'"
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
  </template>
</template>
<style scoped>
h2,
p {
  margin: 0;
}
h2 {
  font-size: 1.45em;
}
p {
  white-space: pre-wrap;
  line-height: 1.6;
}
.stack {
  display: grid;
  align-content: start;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-3);
}
</style>
