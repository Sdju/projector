import { expect, test } from "vite-plus/test";
import { taskRunFromUnknown } from "../modules/agent-task/index.ts";

test("taskRunFromUnknown reads model and knobs from spawn-style input", () => {
  expect(
    taskRunFromUnknown({
      description: "Explore src",
      subagent_type: "explore",
      model: "grok-4.7",
      reasoning_effort: "high",
      fast: true,
    }),
  ).toEqual({ model: "grok-4.7", params: "high · fast" });
  expect(
    taskRunFromUnknown({
      rawInput: { modelId: "claude-sonnet-4", thought_level: "medium", read_only: true },
    }),
  ).toEqual({ model: "claude-sonnet-4", params: "medium · только чтение" });
  expect(taskRunFromUnknown({ _meta: { subagentInput: { model: "child" } } })).toEqual({
    model: "child",
  });
  expect(taskRunFromUnknown({ subagentType: "explore" })).toEqual({});
});
