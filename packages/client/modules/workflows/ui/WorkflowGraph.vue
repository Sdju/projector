<script setup lang="ts">
import { computed, useId } from "vue";
import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import {
  formatWorkflowDuration,
  stepStatusLabel,
  workflowKindPresentation,
} from "../model/presentation.ts";

const props = defineProps<{
  steps: WorkflowStepRecord[];
  selectedStepId?: string;
}>();

const emit = defineEmits<{
  select: [stepId: string];
}>();

interface LayoutNode {
  step: WorkflowStepRecord;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LayoutEdge {
  id: string;
  d: string;
  status: WorkflowStepRecord["status"];
}

const NODE_W = 224;
const NODE_H = 78;
const GAP_X = 56;
const GAP_Y = 20;
const PAD = 20;
const markerId = `wf-arrow-${useId()}`;

const layout = computed(() => {
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  const byId = new Map<string, LayoutNode>();

  const topLevel = props.steps.filter((step) => !step.parentId);
  const childrenByParent = new Map<string, WorkflowStepRecord[]>();
  for (const step of props.steps) {
    if (!step.parentId) continue;
    const list = childrenByParent.get(step.parentId) ?? [];
    list.push(step);
    childrenByParent.set(step.parentId, list);
  }

  let col = 0;
  let maxRow = 1;
  let prevTopId: string | undefined;

  for (const step of topLevel) {
    const x = PAD + col * (NODE_W + GAP_X);
    const y = PAD;
    const node: LayoutNode = { step, x, y, width: NODE_W, height: NODE_H };
    nodes.push(node);
    byId.set(step.id, node);

    if (prevTopId) {
      const prev = byId.get(prevTopId);
      if (prev) {
        const prevChildren = childrenByParent.get(prevTopId) ?? [];
        if (prevChildren.length) {
          for (const child of prevChildren) {
            const childNode = byId.get(child.id);
            if (childNode) edges.push(makeEdge(`${child.id}->${step.id}`, childNode, node));
          }
        } else {
          edges.push(makeEdge(`${prev.step.id}->${step.id}`, prev, node));
        }
      }
    }

    const children = childrenByParent.get(step.id) ?? [];
    if (children.length) {
      col += 1;
      maxRow = Math.max(maxRow, children.length);
      children.forEach((child, idx) => {
        const cx = PAD + col * (NODE_W + GAP_X);
        const cy = PAD + idx * (NODE_H + GAP_Y);
        const childNode: LayoutNode = { step: child, x: cx, y: cy, width: NODE_W, height: NODE_H };
        nodes.push(childNode);
        byId.set(child.id, childNode);
        edges.push(makeEdge(`${step.id}->${child.id}`, node, childNode));
      });
    }

    prevTopId = step.id;
    col += 1;
  }

  const width = Math.max(360, PAD * 2 + Math.max(1, col) * NODE_W + Math.max(0, col - 1) * GAP_X);
  const height = Math.max(118, PAD * 2 + maxRow * NODE_H + Math.max(0, maxRow - 1) * GAP_Y);
  return { nodes, edges, width, height };
});

function makeEdge(id: string, from: LayoutNode, to: LayoutNode): LayoutEdge {
  const x1 = from.x + from.width;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const mid = (x1 + x2) / 2;
  return {
    id,
    status: to.step.status,
    d: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`,
  };
}
</script>

<template>
  <div class="wf-graph">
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
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 8 4 L 0 8 z" class="wf-graph-arrow" />
        </marker>
      </defs>
      <path
        v-for="edge in layout.edges"
        :key="edge.id"
        :d="edge.d"
        class="wf-graph-edge"
        :class="`is-${edge.status}`"
        fill="none"
        :marker-end="`url(#${markerId})`"
      />
      <g
        v-for="node in layout.nodes"
        :key="node.step.id"
        :transform="`translate(${node.x}, ${node.y})`"
        class="wf-graph-node"
        :class="[`is-${node.step.status}`, { 'is-selected': node.step.id === selectedStepId }]"
        role="button"
        tabindex="0"
        :aria-label="`${node.step.label}: ${stepStatusLabel(node.step.status)}`"
        :data-step-id="node.step.id"
        :aria-pressed="node.step.id === selectedStepId"
        @click="emit('select', node.step.id)"
        @keydown.enter.prevent="emit('select', node.step.id)"
        @keydown.space.prevent="emit('select', node.step.id)"
      >
        <title>
          {{ node.step.label }} · {{ workflowKindPresentation[node.step.kind].label }} ·
          {{ stepStatusLabel(node.step.status) }}
        </title>
        <rect :width="node.width" :height="node.height" rx="8" ry="8" class="wf-node-box" />
        <rect width="3" :height="node.height" rx="1.5" class="wf-node-accent" />
        <circle cx="19" cy="23" r="4" class="wf-node-status-dot" />
        <text x="32" y="27" class="wf-node-title">
          {{ node.step.label.length > 25 ? `${node.step.label.slice(0, 24)}…` : node.step.label }}
        </text>
        <text x="16" y="48" class="wf-node-meta">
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
  </div>
</template>

<style scoped>
.wf-graph {
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background:
    radial-gradient(circle at 1px 1px, var(--line) 1px, transparent 0) 0 0 / 20px 20px,
    var(--bg-sunken);
  min-height: 118px;
}

.wf-graph-svg {
  display: block;
  min-width: 100%;
}

.wf-graph-edge {
  stroke: var(--line-strong);
  stroke-width: 1.5;
}

.wf-graph-edge.is-running {
  stroke: var(--info);
  stroke-dasharray: 5 5;
  animation: wf-edge-flow 1s linear infinite;
}

.wf-graph-edge.is-done {
  stroke: color-mix(in srgb, var(--run) 55%, var(--line-strong));
}

.wf-graph-edge.is-error {
  stroke: var(--err);
}

.wf-graph-arrow {
  fill: var(--muted);
}

.wf-graph-node {
  cursor: pointer;
  outline: none;
}

.wf-node-box {
  fill: var(--bg-2);
  stroke: var(--line-strong);
  stroke-width: 1;
  transition:
    fill var(--t-fast),
    stroke var(--t-fast);
}

.wf-graph-node:hover .wf-node-box,
.wf-graph-node:focus-visible .wf-node-box {
  fill: var(--bg-3);
  stroke: var(--focus);
}

.wf-graph-node.is-selected .wf-node-box {
  fill: var(--bg-3);
  stroke: var(--focus);
  stroke-width: 2;
}

.wf-node-accent,
.wf-node-status-dot {
  fill: var(--muted);
}

.wf-graph-node.is-done .wf-node-accent,
.wf-graph-node.is-done .wf-node-status-dot {
  fill: var(--run);
}

.wf-graph-node.is-running .wf-node-accent,
.wf-graph-node.is-running .wf-node-status-dot {
  fill: var(--info);
}

.wf-graph-node.is-running .wf-node-status-dot {
  animation: wf-node-pulse 1.4s ease-in-out infinite;
}

.wf-graph-node.is-needs-user .wf-node-accent,
.wf-graph-node.is-needs-user .wf-node-status-dot {
  fill: var(--warn);
}

.wf-graph-node.is-error .wf-node-accent,
.wf-graph-node.is-error .wf-node-status-dot {
  fill: var(--err);
}

.wf-node-title {
  fill: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}

.wf-node-meta,
.wf-node-duration {
  fill: var(--muted);
  font-size: var(--fs-2xs);
}

.wf-node-state {
  fill: var(--text-2);
  font-size: var(--fs-2xs);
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
