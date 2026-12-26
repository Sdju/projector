import { expect, test } from "vite-plus/test";
import { initCheckpoints } from "../modules/workflows/checkpoint-data.ts";
import { buildCheckpointMap } from "../modules/workflows/checkpoints.ts";

function run(steps) {
  const previous = { steps };
  const save = initCheckpoints(previous, "test");
  for (const step of steps) save(step.id, step.output);
  return previous;
}

function done(id, extra = {}) {
  return { id, status: "done", output: `${id}-out`, ...extra };
}

test("sequential resume drops the target and later steps without dependsOn", () => {
  const previous = run([done("a"), done("b"), done("c")]);
  expect([...buildCheckpointMap(previous, "b").keys()]).toEqual(["a"]);
});

test("dag resume keeps completed siblings that do not depend on the target", () => {
  const previous = run([
    done("plan"),
    done("tests", { dependsOn: ["plan"] }),
    { id: "impl", status: "error", dependsOn: ["plan"] },
    done("docs", { dependsOn: ["plan"] }),
  ]);
  expect([...buildCheckpointMap(previous, "impl").keys()]).toEqual(["plan", "tests", "docs"]);
});

test("dag resume drops dependents of the retried node", () => {
  const previous = run([
    done("plan"),
    done("impl", { dependsOn: ["plan"] }),
    done("review", { dependsOn: ["impl"] }),
  ]);
  expect([...buildCheckpointMap(previous, "impl").keys()]).toEqual(["plan"]);
});

test("dag resume keeps independent root nodes after the target", () => {
  const previous = run([done("tests"), done("docs"), done("report", { dependsOn: ["docs"] })]);
  expect([...buildCheckpointMap(previous, "tests").keys()]).toEqual(["docs", "report"]);
});

test("nested resume invalidates ancestors so the target is executed again", () => {
  const previous = run([
    done("prepare"),
    done("build", { dependsOn: ["prepare"] }),
    done("build/tests", { parentId: "build" }),
    { id: "build/docs", parentId: "build", status: "error" },
  ]);
  expect([...buildCheckpointMap(previous, "build/docs").keys()]).toEqual([
    "prepare",
    "build/tests",
  ]);
});

test("a graph with only independent roots keeps siblings on retry", () => {
  const previous = run([done("a", { dependsOn: [] }), done("b", { dependsOn: [] })]);
  expect([...buildCheckpointMap(previous, "a").keys()]).toEqual(["b"]);
});

test("cached container skips restoring its internal descendants", () => {
  const previous = run([
    done("parallel"),
    done("parallel/keep", { parentId: "parallel" }),
    done("parallel/keep/helper", { parentId: "parallel/keep", output: () => 42 }),
    done("parallel/other", { parentId: "parallel" }),
  ]);
  expect([...buildCheckpointMap(previous, "parallel/other").keys()]).toEqual(["parallel/keep"]);
});
