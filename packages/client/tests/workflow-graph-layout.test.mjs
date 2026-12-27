import { expect, test } from "vite-plus/test";
import { computeWorkflowGraphLayout } from "../modules/workflows/model/graph-layout.ts";

function step(id, extra = {}) {
  return {
    id,
    label: id,
    kind: "step",
    status: "done",
    startedAt: 1,
    endedAt: 2,
    ...extra,
  };
}

test("lays out diamond fan-out and double fan-in with leaf resolution for nested sub-workflow", () => {
  const layout = computeWorkflowGraphLayout([
    step("router"),
    step("spec", { dependsOn: ["router"] }),
    step("risks", { dependsOn: ["router"] }),
    step("subcheck", { dependsOn: ["router"] }),
    step("subcheck/run-subcheck", { kind: "workflow", parentId: "subcheck" }),
    step("synthesis", { dependsOn: ["spec", "risks"] }),
    step("merge", { dependsOn: ["synthesis", "subcheck"] }),
    step("approve", { kind: "ask", dependsOn: ["merge"] }),
  ]);

  const byId = new Map(layout.nodes.map((node) => [node.step.id, node]));

  // Fan-out: spec, risks, subcheck sit in the same column with distinct vertical positions
  expect(byId.get("spec").x).toBe(byId.get("risks").x);
  expect(byId.get("risks").x).toBe(byId.get("subcheck").x);
  expect(byId.get("spec").y).toBeLessThan(byId.get("risks").y);
  expect(byId.get("risks").y).toBeLessThan(byId.get("subcheck").y);

  // Root is vertically centered between its 3 children
  expect(byId.get("router").y).toBe((byId.get("spec").y + byId.get("subcheck").y) / 2);

  // Fan-in 1: synthesis receives edges from both spec and risks
  const intoSynthesis = layout.edges
    .filter((edge) => edge.toId === "synthesis")
    .map((e) => e.fromId);
  expect(intoSynthesis.sort()).toEqual(["risks", "spec"]);

  // Fan-in 2: merge receives edges from synthesis and the nested leaf subcheck/run-subcheck
  const intoMerge = layout.edges.filter((edge) => edge.toId === "merge").map((e) => e.fromId);
  expect(intoMerge.sort()).toEqual(["subcheck/run-subcheck", "synthesis"]);

  // No two nodes in the same column overlap vertically
  const byX = new Map();
  for (const node of layout.nodes) {
    const list = byX.get(node.x) ?? [];
    list.push(node);
    byX.set(node.x, list);
  }
  for (const column of byX.values()) {
    column.sort((a, b) => a.y - b.y);
    for (let i = 1; i < column.length; i++) {
      expect(column[i].y).toBeGreaterThanOrEqual(column[i - 1].y + column[i - 1].height);
    }
  }
});

test("collapses ctx.loop iterations into a single body chain with a loop-back arc", () => {
  const layout = computeWorkflowGraphLayout([
    step("before"),
    step("loop", { kind: "loop", dependsOn: ["before"] }),
    step("loop/iter-1", { parentId: "loop" }),
    step("loop/iter-1/dev", { parentId: "loop/iter-1" }),
    step("loop/iter-1/review", { parentId: "loop/iter-1", dependsOn: ["loop/iter-1/dev"] }),
    step("loop/iter-2", { parentId: "loop" }),
    step("loop/iter-2/dev", { parentId: "loop/iter-2" }),
    step("loop/iter-2/review", { parentId: "loop/iter-2", dependsOn: ["loop/iter-2/dev"] }),
    step("after-loop", { dependsOn: ["loop"] }),
  ]);

  // Container and iteration wrappers are hidden; only real steps remain.
  expect(layout.nodes.map((n) => n.step.id)).toEqual([
    "before",
    "loop/iter-2/dev",
    "loop/iter-2/review",
    "after-loop",
  ]);

  const byId = new Map(layout.nodes.map((node) => [node.step.id, node]));
  expect(byId.get("before").x).toBeLessThan(byId.get("loop/iter-2/dev").x);
  expect(byId.get("loop/iter-2/dev").x).toBeLessThan(byId.get("loop/iter-2/review").x);
  expect(byId.get("loop/iter-2/review").x).toBeLessThan(byId.get("after-loop").x);
  expect(byId.get("loop/iter-2/dev").iterations).toHaveLength(2);
  expect(byId.get("loop/iter-2/review").iterations).toHaveLength(2);

  // Entry and exit connect directly to the collapsed body.
  expect(
    layout.edges.some((e) => !e.loopBack && e.fromId === "before" && e.toId === "loop/iter-2/dev"),
  ).toBe(true);
  expect(
    layout.edges.some(
      (e) => !e.loopBack && e.fromId === "loop/iter-2/review" && e.toId === "after-loop",
    ),
  ).toBe(true);

  // Loop-back arc runs from exit back to entry with iteration badge.
  const loopBack = layout.edges.find((e) => e.loopBack);
  expect(loopBack).toBeDefined();
  expect(loopBack.fromId).toBe("loop/iter-2/review");
  expect(loopBack.toId).toBe("loop/iter-2/dev");
  expect(loopBack.label).toBe("↻ ×2");
  expect(loopBack.labelY).toBeLessThan(byId.get("loop/iter-2/dev").y);
});

test("hidden questions preserve branches, chained dependencies and joins", () => {
  const steps = [
    step("root"),
    step("a", { dependsOn: ["root"] }),
    step("q1", { kind: "ask", dependsOn: ["a"] }),
    step("q2", { kind: "ask", dependsOn: ["q1"] }),
    step("b", { dependsOn: ["root"] }),
    step("c", { dependsOn: ["q2"] }),
    step("join", { dependsOn: ["q1", "q2", "b"] }),
  ];
  const layout = computeWorkflowGraphLayout(steps, undefined, new Set(["q1", "q2"]));
  expect(layout.nodes.map((n) => n.step.id).sort()).toEqual(["a", "b", "c", "join", "root"]);
  expect(layout.edges.map((e) => e.id).sort()).toEqual([
    "a->c",
    "a->join",
    "b->join",
    "root->a",
    "root->b",
  ]);
});
