import { expect, test } from "vite-plus/test";
import { jobItems } from "../modules/agent/modules/jobs/model/activity.ts";
import { jobTurn } from "../modules/agent/modules/jobs/model/job-turn.ts";
import { canContinueInChat } from "../modules/agent/modules/jobs/model/job-continue.ts";
import { jobBarSections } from "../modules/agent/modules/jobs/lib/job-bar.ts";
import {
  resolveTaskRun,
  taskReadout,
  taskRunParts,
  taskSummaryLine,
} from "../modules/agent-core/lib/task-detail.ts";
import { registerBuiltinClientAgents } from "../app/agents.ts";

registerBuiltinClientAgents();

const job = (id, status, extra = {}) => ({
  id,
  backend: "codex",
  task: ` задание ${id} `,
  projectId: "p1",
  status,
  files: [],
  pending: [],
  ...extra,
});

test("the island lists unfinished jobs and marks the ones that wait for the user", () => {
  const items = jobItems([
    job("a", "running"),
    job("b", "needs-user"),
    job("c", "done"),
    job("d", "error"),
    job("e", "stopped"),
    job("f", "queued"),
  ]);
  expect(items.map((item) => item.job.id)).toEqual(["a", "b", "f"]);
  expect(items[0]).toMatchObject({ agent: "Codex", topic: "задание a", busy: true });
  expect(items[1]).toMatchObject({ busy: false, needsUser: true, chat: "job:b" });
});

test("the journal of a job reads as one answer of the agent", () => {
  const turn = jobTurn(
    [
      { at: 1, event: "status", data: { status: "running" } },
      { at: 2, event: "text", data: { text: "привет" } },
      { at: 3, event: "tool", data: { id: "t", name: "Write", input: { file_path: "a" } } },
      { at: 4, event: "tool-result", data: { id: "t", name: "Write", output: "ok" } },
      {
        at: 4,
        event: "judge",
        data: {
          tool: "Read",
          title: "Read file",
          verdict: { score: 1, label: "безопасно", reason: "Только чтение", confidence: "high" },
          decision: "auto",
          at: 4,
        },
      },
      { at: 5, event: "answer", data: { summary: "разрешено" } },
    ],
    "job-x",
    1,
  );
  expect(turn.text.trim()).toBe("привет");
  expect(turn.tools).toMatchObject([{ id: "t", status: "done" }]);
  expect(turn.parts.some((part) => part.type === "judge")).toBe(true);
  expect(turn.parts.at(-1)).toEqual({ type: "note", text: "Ответ на запрос: разрешено" });
});

test("a judged permission reads as a judge note instead of a plain answer", () => {
  const verdict = { score: 3, label: "умеренный", reason: "Удаление", confidence: "high" };
  const turn = jobTurn(
    [
      {
        at: 1,
        event: "judge",
        data: { tool: "bash", verdict, decision: "allowed", at: 2 },
      },
      { at: 2, event: "answer", data: { kind: "permission", summary: "разрешено" } },
      { at: 3, event: "answer", data: { kind: "question", summary: '{"q1":["A"]}' } },
    ],
    "job-y",
    1,
  );
  expect(turn.parts).toEqual([
    { type: "judge", tool: "bash", verdict, decision: "allowed", at: 2 },
    { type: "note", text: 'Ответ на запрос: {"q1":["A"]}' },
  ]);
});

test("only a job in the project itself continues in a chat", () => {
  expect(canContinueInChat(job("a", "done", { sessionId: "s" }))).toBe(true);
  expect(canContinueInChat(job("a", "done"))).toBe(false);
  expect(canContinueInChat(job("a", "done", { sessionId: "s", worktree: { id: "w" } }))).toBe(
    false,
  );
});

test("the dock keeps this chat's finished jobs next to the active ones", () => {
  const own = "projector:p1:chat";
  const sections = jobBarSections(
    [
      job("run", "running", { origin: own, startedAt: 10, createdAt: 10 }),
      job("wait", "needs-user", { startedAt: 10, createdAt: 10 }),
      job("old", "done", { origin: own, endedAt: 50, createdAt: 10 }),
      job("new", "done", { origin: own, endedAt: 90, createdAt: 10 }),
      job("failed", "error", { origin: own, endedAt: 70, createdAt: 10 }),
      job("stopped", "stopped", { origin: own, endedAt: 60, createdAt: 10 }),
      job("other", "done", { origin: "projector:p1:another", endedAt: 100, createdAt: 10 }),
      job("api", "done", { endedAt: 110, createdAt: 10 }),
    ],
    own,
  );
  expect(sections.active.map((item) => item.id)).toEqual(["run", "wait"]);
  expect(sections.recent.map((item) => item.id)).toEqual(["new", "failed", "stopped", "old"]);
  // Without a chat there is no owner: finished work stays out of the dock.
  expect(jobBarSections([job("old", "done", { origin: own })], undefined).recent).toEqual([]);
  expect(jobBarSections([job("old", "done", { origin: own })], own, 1).recent).toHaveLength(1);
});

test("a task summary loses markdown before it reaches the compact row", () => {
  expect(taskSummaryLine("**AgentJob** — это `запись` в job.json")).toBe(
    "AgentJob — это запись в job.json",
  );
  expect(taskSummaryLine("## Итог\n\nСм. [отчёт](https://example.com)")).toBe("Итог См. отчёт");
  expect(taskSummaryLine(undefined)).toBe("");
});

test("a task run falls back to the tool input when the patch omitted the model", () => {
  expect(
    taskRunParts(
      resolveTaskRun(
        { subagent: "explore" },
        JSON.stringify({ model: "grok-4.7", reasoning_effort: "high", fast: true }),
      ),
    ),
  ).toEqual(["агент: explore", "модель: grok-4.7", "high · fast"]);
});

test("a task readout names the agent and the model that worked on it", () => {
  const readout = taskReadout({
    task: {
      id: "t1",
      kind: "agent",
      title: "Разбор",
      status: "done",
      background: false,
      subagent: "Исследователь",
      model: "deepseek-v4",
      params: "high",
    },
    calls: [],
  });
  expect(readout).toContain("Субагент: Исследователь");
  expect(readout).toContain("Модель: deepseek-v4");
  expect(readout).toContain("Параметры: high");
});

test("a page hears about a job that waits for the user or ended, once", async () => {
  const { jobNotices } = await import("../modules/agent/modules/jobs/lib/job-notify.ts");
  const known = new Map();
  // The first look only records what is there.
  expect(jobNotices(known, [job("a", "running"), job("old", "done")])).toEqual([]);
  expect(jobNotices(known, [job("a", "running"), job("old", "done")])).toEqual([]);
  const waiting = jobNotices(known, [
    job("a", "needs-user", { pending: [{ id: "r", kind: "permission", title: "Write" }] }),
  ]);
  expect(waiting).toMatchObject([{ id: "a", title: "Codex ждёт вашего ответа" }]);
  expect(waiting[0].body).toContain("Write");
  expect(jobNotices(known, [job("a", "needs-user")])).toEqual([]);
  expect(jobNotices(known, [job("a", "error", { error: "boom" })])).toMatchObject([
    { title: expect.stringContaining("ошибкой"), body: "boom" },
  ]);
  // A job that started and ended between two polls is still announced.
  expect(jobNotices(known, [job("b", "running"), job("a", "error")])).toEqual([]);
  expect(jobNotices(known, [job("b", "done")])).toMatchObject([
    { id: "b", title: "Codex закончил задание" },
  ]);
});
