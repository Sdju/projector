import type { WorkflowStepRecord } from "@ai-projector/core/modules/workflows/index.ts";
import { collapseLoopSteps } from "./graph-loops.ts";

export interface WorkflowGraphNode {
  step: WorkflowStepRecord;
  /** All iteration records collapsed into this visual node when it belongs to a loop. */
  iterations?: WorkflowStepRecord[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WorkflowGraphEdge {
  id: string;
  fromId: string;
  toId: string;
  d: string;
  status: WorkflowStepRecord["status"];
  loopBack?: boolean;
  label?: string;
  labelX?: number;
  labelY?: number;
}

export interface WorkflowGraphLayout {
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
  width: number;
  height: number;
}

const NODE_W = 224;
const NODE_H = 78;
const GAP_X = 56;
const GAP_Y = 20;
const PAD = 20;
const LOOP_ARC_LIFT = 46;

function makeEdge(id: string, from: WorkflowGraphNode, to: WorkflowGraphNode): WorkflowGraphEdge {
  const x1 = from.x + from.width;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const mid = (x1 + x2) / 2;
  return {
    id,
    fromId: from.step.id,
    toId: to.step.id,
    status: to.step.status,
    d: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`,
  };
}

function makeLoopBackEdge(
  id: string,
  from: WorkflowGraphNode,
  to: WorkflowGraphNode,
  arcTopY: number,
  status: WorkflowStepRecord["status"],
  label: string,
): WorkflowGraphEdge {
  const sameNode = from.step.id === to.step.id;
  const x1 = sameNode ? from.x + from.width * 0.72 : from.x + from.width * 0.65;
  const y1 = from.y;
  const x2 = sameNode ? to.x + to.width * 0.28 : to.x + to.width * 0.35;
  const y2 = to.y;
  const ctrlY = arcTopY - 12;
  const labelX = (x1 + x2) / 2;
  const labelY = 0.125 * y1 + 0.375 * ctrlY + 0.375 * ctrlY + 0.125 * y2;
  return {
    id,
    fromId: from.step.id,
    toId: to.step.id,
    status,
    loopBack: true,
    label,
    labelX,
    labelY,
    d: `M ${x1} ${y1} C ${x1} ${ctrlY}, ${x2} ${ctrlY}, ${x2} ${y2}`,
  };
}

export function computeWorkflowGraphLayout(
  rawSteps: WorkflowStepRecord[],
  selectedStepId?: string,
  hiddenIds?: ReadonlySet<string>,
): WorkflowGraphLayout {
  const { steps, iterationsByNodeId, loopBacks } = collapseLoopSteps(rawSteps, selectedStepId);
  const nodes: WorkflowGraphNode[] = [];
  const edges: WorkflowGraphEdge[] = [];
  const byId = new Map<string, WorkflowGraphNode>();
  const stepById = new Map<string, WorkflowStepRecord>();
  const orderIndex = new Map<string, number>();

  steps.forEach((step, idx) => {
    stepById.set(step.id, step);
    orderIndex.set(step.id, idx);
  });

  const childrenByParent = new Map<string, WorkflowStepRecord[]>();
  for (const step of steps) {
    if (!step.parentId || !stepById.has(step.parentId)) continue;
    const list = childrenByParent.get(step.parentId) ?? [];
    list.push(step);
    childrenByParent.set(step.parentId, list);
  }

  const collectLeaves = (id: string, seen = new Set<string>()): string[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    const children = childrenByParent.get(id) ?? [];
    if (!children.length) return [id];
    const childIds = new Set(children.map((child) => child.id));
    const referencedWithin = new Set<string>();
    for (const child of children) {
      for (const dep of child.dependsOn ?? []) {
        if (childIds.has(dep)) referencedWithin.add(dep);
      }
    }
    const terminalChildren = children.filter((child) => !referencedWithin.has(child.id));
    const targets = terminalChildren.length ? terminalChildren : children;
    return targets.flatMap((child) => collectLeaves(child.id, seen));
  };

  const predsById = new Map<string, string[]>();
  let prevTopId: string | undefined;

  for (const step of steps) {
    const explicitDeps = (step.dependsOn ?? []).filter(
      (dep) => dep !== step.id && stepById.has(dep),
    );
    if (explicitDeps.length) {
      const resolved = explicitDeps
        .flatMap((dep) => collectLeaves(dep))
        .filter((dep) => dep !== step.id);
      predsById.set(step.id, [...new Set(resolved.length ? resolved : explicitDeps)]);
      if (!step.parentId) prevTopId = step.id;
      continue;
    }

    if (step.parentId && stepById.has(step.parentId)) {
      predsById.set(step.id, [step.parentId]);
      continue;
    }

    if (prevTopId) {
      predsById.set(step.id, [...new Set(collectLeaves(prevTopId))]);
    } else {
      predsById.set(step.id, []);
    }
    prevTopId = step.id;
  }

  // Resolve implicit order and nested branches before bypassing hidden nodes.
  const visible = hiddenIds?.size ? steps.filter((step) => !hiddenIds.has(step.id)) : steps;
  if (hiddenIds?.size) {
    for (const step of visible) {
      const deps = new Set(predsById.get(step.id));
      const seen = new Set<string>();
      for (const id of deps) {
        if (!hiddenIds.has(id)) continue;
        deps.delete(id);
        if (seen.has(id)) continue;
        seen.add(id);
        for (const parent of predsById.get(id) ?? []) {
          if (parent !== step.id && !seen.has(parent)) deps.add(parent);
        }
      }
      predsById.set(step.id, [...deps]);
    }
  }

  const colById = new Map<string, number>();
  const visiting = new Set<string>();
  const computeCol = (id: string): number => {
    const cached = colById.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const preds = predsById.get(id) ?? [];
    const col = preds.length ? Math.max(...preds.map((dep) => computeCol(dep) + 1)) : 0;
    visiting.delete(id);
    colById.set(id, col);
    return col;
  };

  let maxCol = 0;
  const columns = new Map<number, WorkflowStepRecord[]>();
  for (const step of visible) {
    const col = computeCol(step.id);
    maxCol = Math.max(maxCol, col);
    const list = columns.get(col) ?? [];
    list.push(step);
    columns.set(col, list);
  }

  const yById = new Map<string, number>();
  const stepSpacing = NODE_H + GAP_Y;

  for (let col = 0; col <= maxCol; col++) {
    const bucket = columns.get(col) ?? [];
    const idealY = (step: WorkflowStepRecord, fallbackIdx: number): number => {
      const preds = predsById.get(step.id) ?? [];
      const ys = preds.map((p) => yById.get(p)).filter((v): v is number => v !== undefined);
      if (!ys.length) return PAD + fallbackIdx * stepSpacing;
      return ys.reduce((sum, v) => sum + v, 0) / ys.length;
    };

    if (col > 0) {
      bucket.sort((a, b) => {
        const diff = idealY(a, 0) - idealY(b, 0);
        return diff !== 0 ? diff : (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
      });
    }

    // Center siblings sharing the same single anchor around that anchor.
    const desired = bucket.map((step, idx) => idealY(step, idx));
    let cursor = 0;
    while (cursor < bucket.length) {
      let end = cursor + 1;
      const anchor = desired[cursor]!;
      while (end < bucket.length && Math.abs(desired[end]! - anchor) < 1) {
        end += 1;
      }
      const count = end - cursor;
      if (count > 1 && col > 0) {
        const startY = anchor - ((count - 1) * stepSpacing) / 2;
        for (let i = 0; i < count; i++) {
          desired[cursor + i] = startY + i * stepSpacing;
        }
      }
      cursor = end;
    }

    // Resolve overlaps top-to-bottom.
    for (let i = 0; i < bucket.length; i++) {
      const minY = i === 0 ? PAD : desired[i - 1]! + stepSpacing;
      desired[i] = Math.max(desired[i]!, minY);
    }

    bucket.forEach((step, idx) => {
      const y = desired[idx]!;
      yById.set(step.id, y);
      const x = PAD + col * (NODE_W + GAP_X);
      const iterations = iterationsByNodeId.get(step.id);
      const node: WorkflowGraphNode = {
        step,
        ...(iterations ? { iterations } : {}),
        x,
        y,
        width: NODE_W,
        height: NODE_H,
      };
      nodes.push(node);
      byId.set(step.id, node);
    });
  }

  // Center a single root node vertically against its direct children in column 1.
  const col0 = columns.get(0) ?? [];
  if (col0.length === 1) {
    const root = col0[0]!;
    const rootChildren = (columns.get(1) ?? []).filter((s) =>
      (predsById.get(s.id) ?? []).includes(root.id),
    );
    if (rootChildren.length > 1) {
      const childYs = rootChildren
        .map((s) => yById.get(s.id))
        .filter((v): v is number => v !== undefined);
      if (childYs.length) {
        const centeredY = (Math.min(...childYs) + Math.max(...childYs)) / 2;
        const rootNode = byId.get(root.id);
        if (rootNode) {
          rootNode.y = centeredY;
          yById.set(root.id, centeredY);
        }
      }
    }
  }

  // Reserve vertical space at the top if any loop-back arc rises above PAD.
  let topOverflow = 0;
  for (const loop of loopBacks) {
    const bodyYs = loop.bodyNodeIds
      .map((id) => byId.get(id)?.y)
      .filter((v): v is number => v !== undefined);
    if (!bodyYs.length) continue;
    const arcTop = Math.min(...bodyYs) - LOOP_ARC_LIFT;
    if (arcTop < PAD + 14) {
      topOverflow = Math.max(topOverflow, PAD + 14 - arcTop);
    }
  }
  if (topOverflow > 0) {
    for (const node of nodes) {
      node.y += topOverflow;
    }
  }

  const edgeKeys = new Set<string>();
  for (const step of visible) {
    const to = byId.get(step.id);
    if (!to) continue;
    for (const predId of predsById.get(step.id) ?? []) {
      const from = byId.get(predId);
      const key = `${predId}->${step.id}`;
      if (!from || edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push(makeEdge(key, from, to));
    }
  }

  for (const loop of loopBacks) {
    const body = loop.bodyNodeIds.filter((id) => byId.has(id));
    const from = byId.get(loop.exitNodeId) ?? byId.get(body.at(-1) ?? "");
    const to = byId.get(loop.entryNodeId) ?? byId.get(body[0] ?? "");
    if (!from || !to) continue;
    const bodyYs = loop.bodyNodeIds
      .map((id) => byId.get(id)?.y)
      .filter((v): v is number => v !== undefined);
    const arcTopY = Math.min(...bodyYs) - LOOP_ARC_LIFT;
    const label = `↻ ×${loop.iterationsCount}`;
    edges.push(makeLoopBackEdge(`loop:${loop.loopId}`, from, to, arcTopY, loop.status, label));
  }

  const colCount = Math.max(1, maxCol + 1);
  const maxBottom = nodes.reduce((max, node) => Math.max(max, node.y + node.height), 0);
  const width = Math.max(360, PAD * 2 + colCount * NODE_W + Math.max(0, colCount - 1) * GAP_X);
  const height = Math.max(118, maxBottom + PAD);
  return { nodes, edges, width, height };
}
