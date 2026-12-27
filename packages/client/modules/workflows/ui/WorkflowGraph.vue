<script setup lang="ts">
import { computed, useId } from "vue";
import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { ImageViewport } from "../../ui/ImageViewport/index.ts";
import { computeWorkflowGraphLayout } from "../model/graph-layout.ts";
import {
  formatWorkflowDuration,
  stepStatusLabel,
  workflowKindPresentation,
} from "../model/presentation.ts";

const props = withDefaults(
  defineProps<{
    steps: WorkflowStepRecord[];
    selectedStepId?: string;
    hiddenIds?: ReadonlySet<string>;
    /** Parent already wraps the graph (expanded dialog). */
    embedded?: boolean;
  }>(),
  { embedded: false },
);

const emit = defineEmits<{
  select: [stepId: string];
}>();

const markerId = `wf-arrow-${useId()}`;
const loopMarkerId = `wf-loop-arrow-${useId()}`;
const layout = computed(() =>
  computeWorkflowGraphLayout(props.steps, props.selectedStepId, props.hiddenIds),
);
const useViewport = computed(() => !props.embedded && layout.value.nodes.length > 0);
const graphStyle = computed(() =>
  useViewport.value ? { "--wf-layout-h": `${layout.value.height}px` } : undefined,
);

function isNodeSelected(node: (typeof layout.value.nodes)[number]): boolean {
  if (!props.selectedStepId) return false;
  if (node.step.id === props.selectedStepId) return true;
  return Boolean(node.iterations?.some((item) => item.id === props.selectedStepId));
}
</script>

<template>
  <div class="wf-graph" :class="{ 'is-viewport': useViewport }" :style="graphStyle">
    <component
      :is="useViewport ? ImageViewport : 'div'"
      v-bind="
        useViewport
          ? {
              width: layout.width,
              height: layout.height,
              alt: 'Схема нод workflow',
              identity: `${layout.width}x${layout.height}`,
              regionLabel: 'Область схемы workflow',
              background: 'transparent',
              backgroundControls: false,
              floating: true,
            }
          : { class: 'wf-graph-host' }
      "
    >
      <svg
        v-if="layout.nodes.length"
        :width="layout.width"
        :height="layout.height"
        class="wf-graph-svg"
        role="group"
        aria-label="Ноды запуска workflow"
      >
        <defs>
          <marker
            :id="markerId"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="5.5"
            markerHeight="5.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 7 4 L 0 7 z" class="wf-graph-arrow" />
          </marker>
          <marker
            :id="loopMarkerId"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 7 4 L 0 7 z" class="wf-graph-arrow is-loop-back" />
          </marker>
        </defs>
        <g v-for="edge in layout.edges" :key="edge.id">
          <path
            :d="edge.d"
            class="wf-graph-edge"
            :class="[`is-${edge.status}`, { 'is-loop-back': edge.loopBack }]"
            fill="none"
            :marker-end="`url(#${edge.loopBack ? loopMarkerId : markerId})`"
          />
          <g
            v-if="edge.label && edge.labelX !== undefined && edge.labelY !== undefined"
            class="wf-loop-badge"
            :transform="`translate(${edge.labelX}, ${edge.labelY})`"
          >
            <rect x="-26" y="-10" width="52" height="20" rx="10" ry="10" class="wf-loop-badge-bg" />
            <text x="0" y="3.5" text-anchor="middle" class="wf-loop-badge-text">
              {{ edge.label }}
            </text>
          </g>
        </g>
        <g
          v-for="node in layout.nodes"
          :key="node.step.id"
          :transform="`translate(${node.x}, ${node.y})`"
          class="wf-graph-node"
          :class="[`is-${node.step.status}`, { 'is-selected': isNodeSelected(node) }]"
          role="button"
          tabindex="0"
          :aria-label="`${node.step.label}: ${stepStatusLabel(node.step.status)}`"
          :data-step-id="node.step.id"
          :aria-pressed="isNodeSelected(node)"
          @pointerdown.stop
          @click="emit('select', node.step.id)"
          @keydown.enter.prevent="emit('select', node.step.id)"
          @keydown.space.prevent="emit('select', node.step.id)"
        >
          <title>
            {{ node.step.label }} · {{ workflowKindPresentation[node.step.kind].label }} ·
            {{ stepStatusLabel(node.step.status) }}
          </title>
          <rect :width="node.width" :height="node.height" rx="10" ry="10" class="wf-node-box" />
          <rect
            x="1.5"
            y="10"
            width="3"
            :height="node.height - 20"
            rx="1.5"
            class="wf-node-accent"
          />
          <circle cx="19" cy="23" r="3.5" class="wf-node-status-dot" />
          <text x="30" y="27" class="wf-node-title">
            {{ node.step.label.length > 24 ? `${node.step.label.slice(0, 23)}…` : node.step.label }}
          </text>
          <text x="16" y="47" class="wf-node-meta">
            {{ workflowKindPresentation[node.step.kind].label }}
          </text>
          <text x="16" y="65" class="wf-node-state">
            {{ stepStatusLabel(node.step.status) }}
          </text>
          <text :x="node.width - 14" y="65" text-anchor="end" class="wf-node-duration">
            {{
              node.step.cached
                ? "из кэша"
                : formatWorkflowDuration(node.step.startedAt, node.step.endedAt)
            }}
          </text>
        </g>
      </svg>
      <div v-else class="wf-graph-empty">
        <ProjectorIcon name="workflow" />
        <span>Ноды появятся здесь после запуска</span>
      </div>
    </component>
  </div>
</template>

<style scoped>
.wf-graph {
  --wf-grid-dot: color-mix(in srgb, var(--line-strong) 38%, transparent);
  --wf-surface: var(--theme-inset-background, var(--bg-sunken));
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background:
    radial-gradient(circle at 1px 1px, var(--wf-grid-dot) 1px, transparent 0) 0 0 / 24px 24px,
    var(--wf-surface);
  min-height: 118px;
}

.wf-graph.is-viewport {
  display: flex;
  flex-direction: column;
  height: clamp(224px, calc(var(--wf-layout-h, 160px) + 112px), min(50vh, 420px));
  min-height: 224px;
  overflow: hidden;
}

.wf-graph.is-viewport :deep(.image-viewport) {
  flex: 1;
  min-height: 0;
  background: transparent;
}

.wf-graph.is-viewport :deep(.image-canvas) {
  background:
    radial-gradient(circle at 1px 1px, var(--wf-grid-dot) 1px, transparent 0) 0 0 / 24px 24px,
    var(--wf-surface);
}

.wf-graph-host {
  min-height: 118px;
}

.wf-graph-svg {
  display: block;
  min-width: 100%;
}

.wf-graph-edge {
  stroke: color-mix(in srgb, var(--line-strong) 80%, transparent);
  stroke-width: 1.35;
}

.wf-graph-edge.is-running {
  stroke: var(--info);
  stroke-dasharray: 5 5;
  animation: wf-edge-flow 1s linear infinite;
}

.wf-graph-edge.is-done {
  stroke: color-mix(in srgb, var(--run) 45%, var(--line-strong));
}

.wf-graph-edge.is-error {
  stroke: var(--err);
}

.wf-graph-edge.is-loop-back {
  stroke: var(--info);
  stroke-width: 1.5;
  stroke-dasharray: 5 4;
}

.wf-graph-edge.is-loop-back.is-running {
  animation: wf-edge-flow 1s linear infinite;
}

.wf-graph-arrow {
  fill: var(--muted);
}

.wf-graph-arrow.is-loop-back {
  fill: var(--info);
}

.wf-loop-badge-bg {
  fill: var(--bg-2);
  stroke: color-mix(in srgb, var(--info) 65%, var(--line));
  stroke-width: 1;
}

.wf-loop-badge-text {
  fill: var(--info);
  font-size: var(--fs-2xs);
  font-weight: 600;
}

.wf-graph-node {
  cursor: pointer;
  outline: none;
}

.wf-node-box {
  fill: color-mix(in srgb, var(--bg-2) 84%, transparent);
  stroke: var(--line);
  stroke-width: 1;
  transition:
    fill var(--t-fast),
    stroke var(--t-fast),
    stroke-width var(--t-fast);
}

.wf-node-accent {
  fill: var(--line-strong);
  opacity: 0.85;
}

.wf-graph-node:hover .wf-node-box,
.wf-graph-node:focus-visible .wf-node-box {
  fill: color-mix(in srgb, var(--bg-3) 90%, transparent);
  stroke: var(--line-strong);
  stroke-width: 1.25;
}

.wf-graph-node.is-done .wf-node-box {
  stroke: color-mix(in srgb, var(--run) 40%, var(--line));
}

.wf-graph-node.is-running .wf-node-box {
  stroke: color-mix(in srgb, var(--info) 65%, var(--line));
}

.wf-graph-node.is-needs-user .wf-node-box {
  stroke: color-mix(in srgb, var(--warn) 65%, var(--line));
}

.wf-graph-node.is-error .wf-node-box {
  stroke: color-mix(in srgb, var(--err) 65%, var(--line));
}

.wf-graph-node.is-selected .wf-node-box {
  fill: color-mix(in srgb, var(--accent) 12%, var(--bg-2));
  stroke: var(--accent);
  stroke-width: 1.75;
}

.wf-node-status-dot {
  fill: var(--muted);
}

.wf-graph-node.is-done .wf-node-status-dot,
.wf-graph-node.is-done .wf-node-accent {
  fill: var(--run);
}

.wf-graph-node.is-running .wf-node-status-dot,
.wf-graph-node.is-running .wf-node-accent {
  fill: var(--info);
}

.wf-graph-node.is-running .wf-node-status-dot {
  animation: wf-node-pulse 1.4s ease-in-out infinite;
}

.wf-graph-node.is-needs-user .wf-node-status-dot,
.wf-graph-node.is-needs-user .wf-node-accent {
  fill: var(--warn);
}

.wf-graph-node.is-error .wf-node-status-dot,
.wf-graph-node.is-error .wf-node-accent {
  fill: var(--err);
}

.wf-node-title {
  fill: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}

.wf-node-meta {
  fill: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-node-duration {
  fill: var(--muted);
  font: var(--fs-2xs) var(--mono);
  font-variant-numeric: tabular-nums;
}

.wf-node-state {
  fill: var(--text-2);
  font-size: var(--fs-2xs);
  font-weight: 500;
}

.wf-graph-node.is-done .wf-node-state {
  fill: var(--run);
}

.wf-graph-node.is-running .wf-node-state {
  fill: var(--info);
}

.wf-graph-node.is-needs-user .wf-node-state {
  fill: var(--warn);
}

.wf-graph-node.is-error .wf-node-state {
  fill: var(--err);
}

.wf-graph-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  min-height: 118px;
  padding: var(--sp-5);
  color: var(--muted);
  font-size: var(--fs-xs);
}

.wf-graph-empty svg {
  width: 18px;
  height: 18px;
}

@keyframes wf-edge-flow {
  to {
    stroke-dashoffset: -10;
  }
}

@keyframes wf-node-pulse {
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .wf-graph-edge.is-running,
  .wf-graph-node.is-running .wf-node-status-dot {
    animation: none;
  }
}
</style>
