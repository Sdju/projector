<script setup lang="ts">
import { computed, inject, onErrorCaptured, ref, shallowRef, watch, type Component } from "vue";
import type { CanvasBlock, CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import {
  compileScript,
  compileTemplate,
  createWidgetHost,
  loadCompiler,
  projectWidgetsVersion,
  registeredWidgets,
  type RenderFn,
  type ScriptFn,
} from "../widget-runtime/index.ts";
import { CANVAS_SCRIPT_ARGS, canvasScopeKey, type CanvasScope } from "./scope.ts";

const props = defineProps<{
  block: Extract<CanvasBlock, { type: "view" }>;
  doc: CanvasDocument;
  projectId: string;
  canvasScope?: CanvasScope;
}>();

const canvasScope = props.canvasScope ?? inject(canvasScopeKey, null);
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const compilerReady = ref(false);
/** The template or script does not compile: nothing to mount. */
const compileError = ref("");
/** The script threw; cleared when it compiles again. */
const scriptError = ref("");
/** A render threw: the block stays mounted with its state; cleared by the next good render. */
const renderError = ref("");
const runtimeError = computed(() => scriptError.value || renderError.value);
const compiledRender = shallowRef<RenderFn>();
const compiledScript = shallowRef<ScriptFn>();

void loadCompiler()
  .then(() => {
    compilerReady.value = true;
  })
  .catch((cause) => {
    compileError.value = message(cause);
  });

watch(
  () => [compilerReady.value, props.block.template, props.block.script ?? ""] as const,
  ([ready, template, source]) => {
    if (!ready) return;
    try {
      compiledRender.value = compileTemplate(template);
      compiledScript.value = source.trim() ? compileScript(source, CANVAS_SCRIPT_ARGS) : undefined;
      compileError.value = "";
      scriptError.value = "";
    } catch (cause) {
      compileError.value = message(cause);
    }
  },
  { immediate: true },
);

// A new function per widget set makes the host render again and resolve the current components.
const render = computed<RenderFn | undefined>(() => {
  void projectWidgetsVersion.value;
  const fn = compiledRender.value;
  return (
    fn &&
    ((ctx, cache) => {
      // Children render after this tree is built and report their own failures again.
      if (renderError.value) renderError.value = "";
      return fn(ctx, cache);
    })
  );
});

const fallbackApi = {
  get id() {
    return props.doc.id;
  },
  get projectId() {
    return props.projectId;
  },
  get title() {
    return props.doc.title;
  },
  get archived() {
    return Boolean(props.doc.archived);
  },
  get data() {
    return props.doc.data ?? {};
  },
  get runs() {
    return Object.freeze({ ...props.doc.runs });
  },
  run: async () => {
    throw new Error("Canvas scope не инициализирован — обновите вкладку");
  },
  exec: async () => {
    throw new Error("Canvas scope не инициализирован — обновите вкладку");
  },
};

const Body: Component = createWidgetHost({
  // Resolved at render time, so project widgets added later are found too.
  components: new Proxy({} as Record<string, Component>, {
    get: (_target, name) => registeredWidgets(props.projectId)[String(name)],
    has: (_target, name) => String(name) in registeredWidgets(props.projectId),
  }),
  render,
  script: compiledScript,
  strict: ref(true),
  fail: (cause) => {
    scriptError.value = message(cause);
  },
  shared: canvasScope?.shared,
  args: () => [
    canvasScope?.usePersist ??
      (() => {
        throw new Error("Canvas scope не инициализирован — обновите вкладку");
      }),
    canvasScope?.canvasApi ?? fallbackApi,
  ],
});

onErrorCaptured((cause) => {
  renderError.value = message(cause);
  return false;
});
</script>
<template>
  <div class="canvas-view">
    <p v-if="compileError || runtimeError" class="canvas-view-error" role="alert">
      {{ compileError || runtimeError }}
    </p>
    <Body v-if="compiledRender && !compileError" />
  </div>
</template>
<style scoped>
.canvas-view {
  min-width: 0;
}
.canvas-view-error {
  margin: 0;
  color: var(--danger, #e5534b);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
