import { expect, test } from "vite-plus/test";
import {
  formatWorkflowDuration,
  formatWorkflowJson,
  lastResumeStep,
  missingInputHint,
  missingOutputHint,
  stepInputView,
  stepStatusHint,
  workflowKindPresentation,
  workflowValueSummary,
} from "../modules/workflows/model/presentation.ts";

test("workflow presentation explains every node kind and its real input contract", () => {
  expect(Object.keys(workflowKindPresentation).sort()).toEqual([
    "agent",
    "ask",
    "decision",
    "git",
    "llm",
    "loop",
    "parallel",
    "shell",
    "step",
    "workflow",
  ]);
  expect(missingInputHint({ kind: "step", status: "done", label: "step", startedAt: 1 })).toContain(
    "options.input",
  );
  expect(
    missingInputHint({ kind: "shell", status: "done", cached: true, label: "shell", startedAt: 1 }),
  ).toContain("кэша");
});

test("entry node without options.input shows the run start values", () => {
  const entry = { id: "first", kind: "step", status: "done", label: "first", startedAt: 1 };
  const nested = {
    ...entry,
    id: "child",
    parentId: "loop",
  };
  const after = { ...entry, id: "second", dependsOn: ["first"] };
  const runInput = { query: "hi" };
  expect(stepInputView(entry, runInput)).toMatchObject({
    source: "run",
    value: runInput,
    title: "Начальный вход workflow",
  });
  expect(stepInputView({ ...entry, input: { local: 1 } }, runInput).source).toBe("step");
  expect(stepInputView(nested, runInput).source).toBe("missing");
  expect(stepInputView(after, runInput).source).toBe("missing");
  expect(stepInputView(entry, undefined).source).toBe("missing");
});

test("workflow presentation distinguishes waiting, empty and cached states", () => {
  expect(
    stepStatusHint({ kind: "ask", status: "needs-user", label: "ask", startedAt: 1 }),
  ).toContain("ответ пользователя");
  expect(
    missingOutputHint({ kind: "step", status: "done", label: "step", startedAt: 1 }),
  ).toContain("undefined");
  expect(
    missingOutputHint({ kind: "shell", status: "running", label: "shell", startedAt: 1 }),
  ).toContain("после завершения");
});

test("workflow values have useful summaries and preserve multiline text", () => {
  expect(workflowValueSummary({ changed: true, files: ["a.ts"] })).toBe("Объект · 2");
  expect(workflowValueSummary(["a.ts"])).toBe("Массив · 1");
  expect(workflowValueSummary("")).toBe("Пустая строка");
  expect(formatWorkflowJson("первая\nвторая")).toBe("первая\nвторая");
  expect(formatWorkflowJson({ ok: true })).toBe('{\n  "ok": true\n}');
});

test("last resume step is the failed or interrupted node, not a full restart", () => {
  const steps = [
    { id: "collect", label: "Собрать", kind: "shell", status: "done", startedAt: 1 },
    { id: "review", label: "Ревью", kind: "llm", status: "error", startedAt: 2, error: "quota" },
  ];
  expect(lastResumeStep({ status: "error", steps })?.id).toBe("review");
  expect(lastResumeStep({ status: "done", steps: [steps[0]] })).toBeUndefined();
  expect(
    lastResumeStep({
      status: "running",
      steps: [
        steps[0],
        { id: "agent", label: "Агент", kind: "agent", status: "running", startedAt: 3 },
      ],
    })?.id,
  ).toBe("agent");
});

test("workflow durations cover milliseconds, seconds and minutes", () => {
  expect(formatWorkflowDuration(100, 450)).toBe("350 мс");
  expect(formatWorkflowDuration(100, 1600)).toBe("1.5 с");
  expect(formatWorkflowDuration(1000, 66_000)).toBe("1 мин 5 с");
});
