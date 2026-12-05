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
