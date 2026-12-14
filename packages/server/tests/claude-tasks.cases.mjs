import { expect, test } from "vite-plus/test";
import { createClaudeEventMapper } from "../../../plugins/claude-code/src/claude-code-events.ts";
import { applyAgentEvent } from "../../client/modules/agent-core/model/turn-events.ts";

const system = (subtype, extra) => ({
  type: "system",
  subtype,
  uuid: "u",
  session_id: "s",
  ...extra,
});

test("subagent and background command messages become task events", () => {
  const events = [];
  const mapper = createClaudeEventMapper((type, data) => events.push([type, data]));
  mapper.handle(system("init", { session_id: "s", model: "claude-opus-4" }));
  mapper.handle(
    system("task_started", {
      task_id: "a1",
      tool_use_id: "tu",
      description: "Найти вызовы",
      subagent_type: "Explore",
      task_type: "local_agent",
    }),
  );
  mapper.handle(
    system("task_started", {
      task_id: "b1",
      description: "npm run dev",
      task_type: "local_bash",
      is_backgrounded: true,
    }),
  );
  mapper.handle(system("task_started", { task_id: "x", description: "watch", ambient: true }));
  mapper.handle(
    system("task_progress", {
      task_id: "a1",
      description: "Найти вызовы",
      usage: { total_tokens: 900, tool_uses: 3, duration_ms: 4000 },
      last_tool_name: "Grep",
    }),
  );
  mapper.handle(
    system("task_notification", { task_id: "a1", status: "completed", summary: "Готово" }),
  );
  expect(events.filter(([type]) => type === "task").map(([, data]) => data.id)).toEqual([
    "a1",
    "b1",
    "a1",
    "a1",
  ]);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks[0]).toMatchObject({
    kind: "agent",
    subagent: "Explore",
    model: "claude-opus-4",
    tool: "tu",
    background: false,
  });
  expect(tasks[1]).toMatchObject({ kind: "shell", background: true });
  expect(tasks[3]).toEqual({ id: "a1", status: "done", summary: "Готово" });
});

test("claude subagent prefers explicit tool_use model over session model", () => {
  const events = [];
  const mapper = createClaudeEventMapper((type, data) => events.push([type, data]));
  mapper.handle(system("init", { session_id: "s", model: "claude-opus-4" }));
  mapper.handle({
    type: "assistant",
    message: {
      id: "m1",
      content: [
        {
          type: "tool_use",
          id: "tu-haiku",
          name: "Agent",
          input: { subagent_type: "Explore", model: "claude-haiku-4", description: "Scan" },
        },
      ],
    },
  });
  mapper.handle(
    system("task_started", {
      task_id: "a2",
      description: "Scan",
      task_type: "local_agent",
      subagent_type: "Explore",
      tool_use_id: "tu-haiku",
    }),
  );
  const task = events.find(([type]) => type === "task")?.[1];
  expect(task).toMatchObject({
    id: "a2",
    kind: "agent",
    subagent: "Explore",
    model: "claude-haiku-4",
  });
});

test("task events are merged into one row of the answer", () => {
  const state = { permissions: [], questions: [] };
  const turn = { id: "t", role: "assistant", text: "", tools: [] };
  const apply = (data) => applyAgentEvent(state, turn, { event: "task", data }, () => {});
  apply({ id: "a1", kind: "agent", title: "Поиск", status: "running", background: true });
  apply({ id: "a1", tools: 2 });
  apply({ id: "a1", status: "done" });
  expect(turn.tasks).toEqual([
    {
      id: "a1",
      kind: "agent",
      title: "Поиск",
      status: "done",
      background: true,
      tools: 2,
      startedAt: expect.any(Number),
      endedAt: expect.any(Number),
    },
  ]);
});
