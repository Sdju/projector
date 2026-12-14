import { expect, test } from "vite-plus/test";
import { buildPresetWorkflowInput } from "@ai-projector/core/modules/agent-preset/index.ts";
import {
  chatPresetsOf,
  workflowPresetsOf,
} from "../modules/agent-presets/model/workflow-launch.ts";

const agent = {
  id: "preset-a",
  title: "Ревью",
  prompt: "Проверь diff.",
  source: "global",
};
const workflow = {
  id: "preset-w",
  title: "Сборка",
  prompt: "fast",
  workflowId: "project/build",
  workflowInput: { mode: "deep" },
  source: "project",
};

test("workflow presets are split from chat chips", () => {
  const all = [agent, workflow];
  expect(chatPresetsOf(all)).toEqual([agent]);
  expect(workflowPresetsOf(all)).toEqual([workflow]);
});

test("form values overlay the base workflow input", () => {
  expect(buildPresetWorkflowInput(workflow, { mode: "fast", tags: ["a"] })).toEqual({
    mode: "fast",
    tags: ["a"],
    prompt: "fast",
  });
});
