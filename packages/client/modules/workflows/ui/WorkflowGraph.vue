<script setup lang="ts">
import { computed } from "vue";
import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";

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
}

const NODE_W = 196;
const NODE_H = 58;
const GAP_X = 48;
const GAP_Y = 18;
const PAD = 20;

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
  const height = Math.max(110, PAD * 2 + maxRow * NODE_H + Math.max(0, maxRow - 1) * GAP_Y);
  return { nodes, edges, width, height };
});

function makeEdge(id: string, from: LayoutNode, to: LayoutNode): LayoutEdge {
  const x1 = from.x + from.width;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const mid = (x1 + x2) / 2;
  return { id, d: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}` };
}

function durationText(step: WorkflowStepRecord): string {
  const end = step.endedAt ?? Date.now();
  const ms = Math.max(0, end - step.startedAt);
  if (ms < 1000) return `${ms} мс`;
  return `${(ms / 1000).toFixed(1)} с`;
}
</script>

<template>
  <div class="wf-graph">
    <svg
      v-if="layout.nodes.length"
      :width="layout.width"
      :height="layout.height"
      class="wf-graph-svg"
    >
      <path
        v-for="edge in layout.edges"
        :key="edge.id"
        :d="edge.d"
        class="wf-graph-edge"
        fill="none"
      />
      <g
        v-for="node in layout.nodes"
        :key="node.step.id"
        :transform="`translate(${node.x}, ${node.y})`"
        class="wf-graph-node"
        :class="[`is-${node.step.status}`, { 'is-selected': node.step.id === selectedStepId }]"
        @click="emit('select', node.step.id)"
      >
        <rect :width="node.width" :height="node.height" rx="8" ry="8" class="wf-node-box" />
        <text x="12" y="22" class="wf-node-title">
          {{ node.step.label.slice(0, 24) }}
        </text>
        <text x="12" y="42" class="wf-node-meta">
          {{ node.step.kind }} · {{ node.step.cached ? "cached" : durationText(node.step) }}
        </text>
      </g>
    </svg>
    <div v-else class="wf-graph-empty">Шаги появятся здесь после запуска</div>
  </div>
</template>

<style scoped>
.wf-graph {
  overflow: auto;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.25));
  border-radius: 8px;
  background: var(--surface-1, rgba(128, 128, 128, 0.06));
  min-height: 112px;
}

.wf-graph-svg {
  display: block;
}

.wf-graph-edge {
  stroke: var(--border-strong, rgba(140, 140, 160, 0.45));
  stroke-width: 1.75;
}

.wf-graph-node {
  cursor: pointer;
}

.wf-node-box {
  fill: var(--surface-2, rgba(30, 32, 40, 0.85));
  stroke: var(--border, rgba(140, 140, 160, 0.35));
  stroke-width: 1.25;
  transition: stroke 120ms ease;
}

.wf-graph-node.is-done .wf-node-box {
  stroke: #34d399;
}

.wf-graph-node.is-running .wf-node-box {
  stroke: #60a5fa;
}

.wf-graph-node.is-needs-user .wf-node-box {
  stroke: #fbbf24;
}

.wf-graph-node.is-error .wf-node-box {
  stroke: #f87171;
}

.wf-graph-node.is-selected .wf-node-box {
  stroke-width: 2.25;
}

.wf-node-title {
  fill: var(--text, currentColor);
  font-size: 12px;
  font-weight: 600;
}

.wf-node-meta {
  fill: var(--text-muted, rgba(160, 160, 180, 0.85));
  font-size: 11px;
}

.wf-graph-empty {
  padding: 24px;
  text-align: center;
  opacity: 0.65;
  font-size: 13px;
}
</style>
