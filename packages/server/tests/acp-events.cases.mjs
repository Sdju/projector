import { expect, test, vi } from "vite-plus/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAcpEventMapper,
  createAcpReplayCollector,
} from "../modules/agents/acp/acp-events.ts";
import { extendPlainDialect, isCompactCommand } from "../modules/agents/acp/acp-dialect.ts";
import { codexNotice, createCodexDialect } from "../modules/agents/codex/dialect.ts";
import { createKimiDialect } from "../modules/agents/kimi/dialect.ts";
import { kimiBackgroundState } from "../modules/agents/kimi/background-state.ts";
import { createOpencodeDialect } from "../modules/agents/opencode/dialect.ts";

/** A dialect that marks one tool as a tracked background agent until a later end patch. */
function createBackgroundHoldDialect() {
  const open = new Set();
  return extendPlainDialect({
    call(update, id) {
      if (update.title !== "Agent" || open.has(id)) return [];
      open.add(id);
      return [
        {
          id,
          kind: "agent",
          title: "hold",
          status: "running",
          background: true,
          tool: id,
        },
      ];
    },
    end(update, id) {
      if (!open.delete(id)) return [];
      return [
        {
          id,
          status: update.status === "failed" ? "error" : "done",
        },
      ];
    },
  });
}

const delta = (data) => ({
  sessionUpdate: "tool_call_update",
  toolCallId: "t1",
  _meta: { terminal_output_delta: { data, terminal_id: "t1" } },
});

test("command output streamed as terminal deltas becomes the tool result", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "ls",
    status: "in_progress",
  });
  mapper.handleUpdate("s", delta("one\n"));
  mapper.handleUpdate("s", delta("two\n"));
  expect(
    events.filter(([type]) => type === "tool-output").map(([, data]) => data.chunk),
  ).toStrictEqual(["one\n", "two\n"]);
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
  });
  expect(events.at(-1)).toEqual(["tool-result", { id: "t1", name: "ls", output: "one\ntwo\n" }]);
});

test("what the agent says to display wins over rawOutput metadata", () => {
  const events = [];
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "OpenCode");
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "shell",
    kind: "execute",
    status: "pending",
    rawInput: { command: "ls" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "file.txt\n" } }],
    rawOutput: { metadata: { status: "completed", truncated: false, exit: 0 } },
  });
  expect(events.at(-1)).toEqual(["tool-result", { id: "t1", name: "shell", output: "file.txt\n" }]);
});

test("a failed command keeps its streamed output as the error", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "x",
    status: "in_progress",
  });
  mapper.handleUpdate("s", delta("boom"));
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "failed",
  });
  expect(events.at(-1)[1].error).toBe("boom");
});

test("replay rebuilds output from deltas too", () => {
  const collector = createAcpReplayCollector("codex", "s", createCodexDialect());
  collector.handleUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "ls",
    status: "in_progress",
  });
  collector.handleUpdate(delta("out"));
  collector.handleUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
  });
  expect(collector.turns[0].tools[0]).toMatchObject({ status: "done", detail: "out" });
});

const child = {
  "opencode/child-session": { id: "ses_c", parentID: "ses_p", depth: 1, title: "List files" },
};

test("opencode subagent calls nest under its call and report as a task", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  const update = (data) => mapper.handleUpdate("s", data);
  update({
    sessionUpdate: "tool_call",
    toolCallId: "sub",
    title: "subagent",
    kind: "think",
    status: "pending",
    rawInput: {},
  });
  update({
    sessionUpdate: "tool_call_update",
    toolCallId: "sub",
    status: "in_progress",
    rawInput: { agent: "explore", description: "List files", prompt: "p" },
  });
  update({
    sessionUpdate: "tool_call",
    toolCallId: "ses_c:1",
    title: "List files: shell",
    kind: "execute",
    status: "pending",
    rawInput: {},
    _meta: child,
  });
  update({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "found 3 files" },
    _meta: child,
  });
  update({
    sessionUpdate: "tool_call_update",
    toolCallId: "ses_c:1",
    status: "completed",
    content: [],
    _meta: child,
  });
  update({
    sessionUpdate: "tool_call_update",
    toolCallId: "sub",
    status: "completed",
    content: [
      {
        type: "content",
        content: { type: "text", text: '<subagent state="completed">\n3\n</subagent>' },
      },
    ],
  });
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "3" } });
  expect(mapper.text).toBe("3");
  expect(events.find(([type, data]) => type === "tool" && data.id === "ses_c:1")[1]).toMatchObject({
    name: "shell",
    parent: "sub",
  });
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks[0]).toMatchObject({
    id: "sub",
    kind: "agent",
    title: "List files",
    subagent: "explore",
    status: "running",
  });
  expect(tasks).toContainEqual({ id: "sub", tools: 1, lastTool: "shell" });
  expect(tasks).toContainEqual({ id: "sub", summary: "found 3 files" });
  expect(tasks.at(-1)).toEqual({ id: "sub", status: "done", summary: "found 3 files", tools: 1 });
});

const readResult = (id, text) => ({
  sessionUpdate: "tool_call_update",
  toolCallId: id,
  status: "completed",
  content: [{ type: "content", content: { type: "text", text } }],
});

test("kimi read result loses its numbered lines", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "r1",
    title: "Reading AGENTS.md",
    kind: "read",
    status: "in_progress",
    rawInput: { path: "AGENTS.md" },
  });
  mapper.handleUpdate("s", readResult("r1", "1\t# Projector\n2\t\n3\tЛокальный лаунчер\n4\tКонец"));
  expect(events.at(-1)).toEqual([
    "tool-result",
    { id: "r1", name: "Reading AGENTS.md", output: "# Projector\n\nЛокальный лаунчер\nКонец" },
  ]);
});

test("kimi leaves text that is not a numbered read untouched", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "b1",
    title: "Running tests",
    kind: "execute",
    status: "in_progress",
  });
  mapper.handleUpdate("s", readResult("b1", "1\tnot a file\nplain line"));
  expect(events.at(-1)).toEqual([
    "tool-result",
    { id: "b1", name: "Running tests", output: "1\tnot a file\nplain line" },
  ]);
});

test.each([
  ["completed", "done"],
  ["failed", "error"],
  ["lost", "stopped"],
])("kimi background Agent holds ACP until the native task record is %s", async (native, chat) => {
  const home = await mkdtemp(join(tmpdir(), "projector-kimi-tasks-"));
  try {
    const taskDirectory = join(home, ".kimi-code/sessions/wd_test/session_s/agents/main/tasks");
    await mkdir(taskDirectory, { recursive: true });
    const manifest = join(taskDirectory, "agent-x.json");
    const events = [];
    const mapper = createAcpEventMapper(
      (type, data) => events.push([type, data]),
      "Kimi",
      createKimiDialect(kimiBackgroundState(home)),
      { sessionId: () => "session_s" },
    );
    mapper.handleUpdate("s", {
      sessionUpdate: "tool_call",
      toolCallId: "a1",
      title: "Agent",
      kind: "other",
      status: "in_progress",
      rawInput: {
        description: "Fix trust",
        subagent_type: "coder",
        run_in_background: true,
        prompt: "do it",
      },
    });
    expect(events).toContainEqual([
      "task",
      {
        id: "a1",
        kind: "agent",
        title: "Fix trust",
        status: "running",
        background: true,
        subagent: "coder",
        prompt: "do it",
        tool: "a1",
      },
    ]);
    expect(mapper.pendingBackground).toBe(1);
    expect(mapper.keepsProcess).toBe(true);
    mapper.handleUpdate(
      "s",
      readResult(
        "a1",
        "task_id: agent-x\nstatus: running\nagent_id: agent-0\nactual_subagent_type: coder\nautomatic_notification: true\n\ndescription: Fix trust\n",
      ),
    );
    expect(mapper.pendingBackground).toBe(1);
    expect(mapper.keepsProcess).toBe(true);
    const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
    expect(tasks.at(-1)).toMatchObject({
      id: "a1",
      status: "running",
      background: true,
      session: "agent-0",
      subagent: "coder",
    });
    await writeFile(manifest, "{");
    expect(mapper.pollBackground()).toBe(1);
    await writeFile(
      manifest,
      JSON.stringify({ kind: "agent", taskId: "other", status: "completed" }),
    );
    expect(mapper.pollBackground()).toBe(1);
    const settled = mapper.waitBackground();
    await writeFile(
      manifest,
      JSON.stringify({
        kind: "agent",
        taskId: "agent-x",
        status: native,
        endedAt: 123,
      }),
    );
    expect(mapper.pollBackground()).toBe(0);
    await settled;
    expect(events.at(-1)).toEqual(["task", { id: "a1", status: chat, endedAt: 123 }]);
    expect(mapper.keepsProcess).toBe(false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("kimi background Agent terminal receipt releases the connection hold", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "a2",
    title: "Agent",
    kind: "other",
    status: "in_progress",
    rawInput: {
      description: "Fix trust",
      subagent_type: "coder",
      run_in_background: true,
      prompt: "do it",
    },
  });
  expect(mapper.keepsProcess).toBe(true);
  mapper.handleUpdate(
    "s",
    readResult(
      "a2",
      "agent_id: agent-0\nactual_subagent_type: coder\nstatus: failed\nstop_reason: provider_error\n\nsubagent error: quota\n",
    ),
  );
  expect(mapper.pendingBackground).toBe(0);
  expect(mapper.keepsProcess).toBe(false);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks.at(-1)).toMatchObject({
    id: "a2",
    status: "error",
    background: true,
    session: "agent-0",
    subagent: "coder",
  });
});

test("kimi detached Bash holds ACP until the native process record is completed", async () => {
  const home = await mkdtemp(join(tmpdir(), "projector-kimi-bash-"));
  try {
    const taskDirectory = join(home, ".kimi-code/sessions/wd_test/session_s/agents/main/tasks");
    await mkdir(taskDirectory, { recursive: true });
    const manifest = join(taskDirectory, "bash-x.json");
    const events = [];
    const mapper = createAcpEventMapper(
      (type, data) => events.push([type, data]),
      "Kimi",
      createKimiDialect(kimiBackgroundState(home)),
      { sessionId: () => "session_s" },
    );
    mapper.handleUpdate("s", {
      sessionUpdate: "tool_call",
      toolCallId: "b1",
      title: "Bash",
      kind: "execute",
      status: "in_progress",
      rawInput: { command: "vp run check", timeout: 300 },
    });
    mapper.handleUpdate(
      "s",
      readResult(
        "b1",
        [
          "task_id: bash-x",
          "pid: 123",
          "description: Bash: vp run check",
          "status: running",
          "automatic_notification: true",
          "next_step: The completion arrives automatically in a later turn.",
          "human_shell_hint: The task is visible in the background-task panel.",
        ].join("\n"),
      ),
    );
    expect(mapper.pendingBackground).toBe(1);
    expect(mapper.keepsProcess).toBe(true);
    const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
    expect(tasks.at(-1)).toMatchObject({
      id: "b1",
      kind: "shell",
      title: "vp run check",
      status: "running",
      background: true,
      tool: "b1",
    });
    await writeFile(manifest, "{");
    expect(mapper.pollBackground()).toBe(1);
    await writeFile(
      manifest,
      JSON.stringify({
        kind: "process",
        taskId: "bash-x",
        status: "completed",
        endedAt: 123,
      }),
    );
    expect(mapper.pollBackground()).toBe(0);
    expect(events.at(-1)).toEqual(["task", { id: "b1", status: "done", endedAt: 123 }]);
    expect(mapper.keepsProcess).toBe(false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("kimi explicit background Bash is a soft hold", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "b2",
    title: "Bash",
    kind: "execute",
    status: "in_progress",
    rawInput: { command: "dev server", run_in_background: true },
  });
  mapper.handleUpdate(
    "s",
    readResult(
      "b2",
      [
        "task_id: bash-y",
        "pid: 456",
        "description: Dev server",
        "status: running",
        "automatic_notification: true",
      ].join("\n"),
    ),
  );
  expect(mapper.pendingBackground).toBe(0);
  expect(mapper.keepsProcess).toBe(true);
  expect(mapper.hadBackground).toBe(false);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({
    id: "b2",
    kind: "shell",
    title: "Dev server",
    status: "running",
    background: true,
    hold: false,
    tool: "b2",
  });
});

test("kimi WaitFor completion closes background Bash and keeps follow-up pending", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "6:b1",
    title: "Bash",
    kind: "execute",
    status: "in_progress",
    rawInput: {
      command: "vp run check",
      run_in_background: true,
      description: "Полная проверка",
    },
  });
  mapper.handleUpdate(
    "s",
    readResult(
      "6:b1",
      "task_id: bash-vjuqbd5w\npid: 668838\ndescription: Полная проверка\nstatus: running\nautomatic_notification: true\n",
    ),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "6:w1",
    title: "WaitFor",
    kind: "other",
    status: "in_progress",
    rawInput: { task_id: "bash-vjuqbd5w", timeout: 90 },
  });
  mapper.handleUpdate(
    "s",
    readResult("6:w1", "wait_status: timed_out\ntask_id: bash-vjuqbd5w\nstatus: running\n"),
  );
  expect(mapper.hadBackground).toBe(false);

  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "6:w2",
    title: "WaitFor",
    kind: "other",
    status: "in_progress",
    rawInput: { task_id: "bash-vjuqbd5w", timeout: 90 },
  });
  // Kimi emits a second tool_call_update for the background Bash when the process finishes,
  // followed by the WaitFor completion result.
  mapper.handleUpdate(
    "s",
    readResult("6:b1", "Command executed successfully.\ntask_id: bash-vjuqbd5w\n"),
  );
  mapper.handleUpdate(
    "s",
    readResult(
      "6:w2",
      "wait_status: completed\ntask_id: bash-vjuqbd5w\nstatus: completed\nexit_code: 0\n",
    ),
  );
  expect(mapper.pendingBackground).toBe(0);
  expect(mapper.keepsProcess).toBe(false);
  expect(mapper.hadBackground).toBe(true);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks.at(-1)).toMatchObject({ id: "6:b1", status: "done" });
});

test("kimi 2.7+ JSON-encoded background Bash receipt survives sibling tools until handoff", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "0:b1",
    title: "Bash",
    kind: "execute",
    status: "in_progress",
    rawInput: { command: "vp dev --port 5183", run_in_background: true, description: "Dev server" },
  });
  mapper.handleUpdate(
    "s",
    readResult(
      "0:b1",
      JSON.stringify([
        {
          type: "text",
          text: "task_id: bash-rb7t40d1\npid: 300609\ndescription: Dev server\nstatus: running\nautomatic_notification: true\n",
        },
      ]),
    ),
  );
  expect(mapper.keepsProcess).toBe(true);
  expect(mapper.hadBackground).toBe(false);

  // Background process fails mid-step, then sibling tools and text finish the same step.
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "0:b1",
    status: "failed",
    content: [
      { type: "content", content: { type: "text", text: "Command failed with exit code: 1." } },
    ],
  });
  expect(mapper.hadBackground).toBe(true);

  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Проверяю сервер." },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "0:g1",
    title: "Grep",
    kind: "read",
    status: "in_progress",
    rawInput: { pattern: "router-view" },
  });
  mapper.handleUpdate("s", readResult("0:g1", "App.vue:152: <router-view />"));

  // Kimi still triggers completionHandoff at the end of the step, so follow-up must stay armed.
  expect(mapper.hadBackground).toBe(true);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks.at(-1)).toMatchObject({ id: "0:b1", status: "error" });
});

test("kimi TaskStop closes tracked background task and arms follow-up even for prior-turn tasks", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "4:b1",
    title: "Bash",
    kind: "execute",
    status: "in_progress",
    rawInput: { command: "vp dev", run_in_background: true, description: "Standard mode" },
  });
  mapper.handleUpdate(
    "s",
    readResult(
      "4:b1",
      JSON.stringify([
        {
          type: "text",
          text: "task_id: bash-368res6h\npid: 309092\ndescription: Standard mode\nstatus: running\nautomatic_notification: true\n",
        },
      ]),
    ),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "4:s1",
    title: "TaskStop",
    kind: "other",
    status: "in_progress",
    rawInput: { task_id: "bash-368res6h", reason: "Switch mode" },
  });
  mapper.handleUpdate(
    "s",
    readResult(
      "4:s1",
      "Wall time: 33.491 seconds\ntask_id: bash-368res6h\nstatus: killed\nreason: Switch mode",
    ),
  );
  expect(mapper.keepsProcess).toBe(false);
  expect(mapper.hadBackground).toBe(true);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks.at(-1)).toMatchObject({ id: "4:b1", status: "stopped" });

  // A fresh dialect (next turn) stopping a task started earlier still arms follow-up.
  const nextMapper = createAcpEventMapper(() => {}, "Kimi", createKimiDialect());
  nextMapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "5:s1",
    title: "TaskStop",
    kind: "other",
    status: "completed",
    content: [
      {
        type: "content",
        content: {
          type: "text",
          text: "Wall time: 10.0 seconds\ntask_id: bash-old\nstatus: killed\nreason: Cleanup",
        },
      },
    ],
  });
  expect(nextMapper.hadBackground).toBe(true);
});

test("kimi run_in_background Bash finishing without a running receipt arms follow-up", () => {
  const mapper = createAcpEventMapper(() => {}, "Kimi", createKimiDialect());
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "3:b1",
    title: "Bash",
    kind: "execute",
    status: "in_progress",
    rawInput: { command: "vp run check", run_in_background: true, description: "Full gate" },
  });
  // Kimi 2.7+ ACP emits no intermediate receipt; only the final output arrives when the process exits.
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "3:b1",
    status: "failed",
    content: [
      {
        type: "content",
        content: { type: "text", text: "Tool output exceeded 50000 characters..." },
      },
    ],
  });
  expect(mapper.hadBackground).toBe(true);
});

test("kimi WaitFor interrupted by steer arms follow-up for completionHandoff", () => {
  const mapper = createAcpEventMapper(() => {}, "Kimi", createKimiDialect());
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "5:w1",
    title: "WaitFor",
    kind: "other",
    status: "in_progress",
    rawInput: { task_id: "bash-i1ld8h0e", timeout: 90 },
  });
  mapper.handleUpdate(
    "s",
    readResult(
      "5:w1",
      "wait_status: interrupted\nreason: steer\ntask_id: bash-i1ld8h0e\nwaited_ms: 14099\n",
    ),
  );
  expect(mapper.hadBackground).toBe(true);
});

test("kimi background state falls back to task.terminated in wire.jsonl (Kimi 2.7+)", async () => {
  const home = await mkdtemp(join(tmpdir(), "projector-kimi-wire-state-"));
  try {
    const agentDir = join(home, ".kimi-code/sessions/wd_test/session_s/agents/main");
    await mkdir(agentDir, { recursive: true });
    const wire = join(agentDir, "wire.jsonl");
    await writeFile(
      wire,
      `${JSON.stringify({
        type: "task.started",
        agentId: "main",
        info: { taskId: "bash-w1", kind: "process", status: "running" },
      })}\n`,
    );
    const readState = kimiBackgroundState(home);
    expect(readState("session_s", "bash-w1")).toBeUndefined();
    await writeFile(
      wire,
      [
        JSON.stringify({
          type: "task.started",
          agentId: "main",
          info: { taskId: "bash-w1", kind: "process", status: "running" },
        }),
        JSON.stringify({
          type: "task.terminated",
          agentId: "main",
          info: { taskId: "bash-w1", kind: "process", status: "completed", endedAt: 456 },
        }),
      ].join("\n") + "\n",
    );
    expect(readState("session_s", "bash-w1")).toEqual({ status: "completed", endedAt: 456 });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("kimi task output receipt does not start another shell task", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Kimi",
    createKimiDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "TaskOutput",
    kind: "other",
    status: "in_progress",
    rawInput: { task_id: "bash-x" },
  });
  mapper.handleUpdate(
    "s",
    readResult("t1", "task_id: bash-x\nstatus: running\nkind: process\ncommand: vp run check\n"),
  );
  expect(mapper.pendingBackground).toBe(0);
  expect(events.some(([type]) => type === "task")).toBe(false);
});

test("opencode read result loses its frame and line numbers", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "r1",
    title: "read",
    kind: "read",
    status: "pending",
    rawInput: {},
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "r1",
    status: "in_progress",
    rawInput: { path: "/p/a.ts" },
  });
  mapper.handleUpdate(
    "s",
    readResult("r1", "Read file /p/a.ts, lines 3-5\n3: const a = 1;\n4: \n5: const b = 2;"),
  );
  expect(events.at(-1)).toEqual([
    "tool-result",
    { id: "r1", name: "read", output: "const a = 1;\n\nconst b = 2;" },
  ]);
});

test("opencode read handles an empty file and a truncated tail", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  const read = (id, text) => {
    mapper.handleUpdate("s", {
      sessionUpdate: "tool_call",
      toolCallId: id,
      title: "read",
      kind: "read",
      status: "pending",
      rawInput: {},
    });
    mapper.handleUpdate("s", readResult(id, text));
    return events.at(-1)[1].output;
  };
  expect(read("empty", "Read file /p/empty.ts, 0 lines")).toBe("");
  expect(
    read(
      "tail",
      "Read file /p/a.ts, lines 1-2\n1: a\n2: b\n[Output truncated. Continue reading with offset: 3]",
    ),
  ).toBe("a\nb\n[Output truncated. Continue reading with offset: 3]");
});

test("opencode leaves the result of a non-read call untouched", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "sh",
    title: "shell",
    kind: "execute",
    status: "pending",
    rawInput: { command: "cat a.ts" },
  });
  mapper.handleUpdate("s", readResult("sh", "Read file /p/a.ts, lines 1-1\n1: a"));
  expect(events.at(-1)).toEqual([
    "tool-result",
    { id: "sh", name: "shell", output: "Read file /p/a.ts, lines 1-1\n1: a" },
  ]);
});

test("opencode replay stores the cleaned read result", () => {
  const collector = createAcpReplayCollector("opencode", "s", createOpencodeDialect());
  collector.handleUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "r1",
    title: "read",
    kind: "read",
    status: "pending",
    rawInput: {},
  });
  collector.handleUpdate(readResult("r1", "Read file /p/a.ts, lines 1-1\n1: const a = 1;"));
  expect(collector.turns[0].tools[0]).toMatchObject({ status: "done", detail: "const a = 1;" });
});

test("opencode background subagent hold clears when OpenCode idle_outcome is set", async () => {
  vi.useFakeTimers();
  try {
    const events = [];
    const outcomes = new Map();
    const mapper = createAcpEventMapper(
      (type, data) => events.push([type, data]),
      "OpenCode",
      createOpencodeDialect({
        idleOutcomes: (ids) => {
          const found = new Map();
          for (const id of ids) if (outcomes.has(id)) found.set(id, outcomes.get(id));
          return found;
        },
      }),
    );
    mapper.handleUpdate("s", {
      sessionUpdate: "tool_call_update",
      toolCallId: "sub",
      status: "in_progress",
      rawInput: { agent: "general", background: true, description: "Fix trust" },
    });
    mapper.handleUpdate(
      "s",
      readResult(
        "sub",
        "The subagent is working in the background (sessionID: ses_idle1). You will be notified automatically when it finishes.\n",
      ),
    );
    expect(mapper.pendingBackground).toBe(1);
    let released = false;
    const waiting = mapper.waitBackground().then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);
    outcomes.set("ses_idle1", "done");
    await vi.advanceTimersByTimeAsync(1000);
    await waiting;
    expect(released).toBe(true);
    expect(mapper.pendingBackground).toBe(0);
    expect(events.filter(([type]) => type === "task").at(-1)?.[1]).toMatchObject({
      id: "sub",
      status: "done",
      background: true,
      session: "ses_idle1",
    });
  } finally {
    vi.useRealTimers();
  }
});

test("opencode background subagent holds the connection until notify", async () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "sub",
    title: "subagent",
    kind: "think",
    status: "pending",
    rawInput: {},
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sub",
    status: "in_progress",
    rawInput: {
      agent: "general",
      background: true,
      description: "Fix trust",
      prompt: "do it",
    },
  });
  expect(mapper.pendingBackground).toBe(1);
  expect(mapper.keepsProcess).toBe(true);
  mapper.handleUpdate(
    "s",
    readResult(
      "sub",
      "The subagent is working in the background (sessionID: ses_child1). You will be notified automatically when it finishes.\n",
    ),
  );
  expect(mapper.pendingBackground).toBe(1);
  let released = false;
  const waiting = mapper.waitBackground().then(() => {
    released = true;
  });
  await Promise.resolve();
  expect(released).toBe(false);
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: {
      type: "text",
      text: '<subagent sessionID="ses_child1" state="completed">\nok\n</subagent>',
    },
  });
  await waiting;
  expect(released).toBe(true);
  expect(mapper.pendingBackground).toBe(0);
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks[0]).toMatchObject({
    id: "sub",
    kind: "agent",
    title: "Fix trust",
    status: "running",
    background: true,
    subagent: "general",
    prompt: "do it",
  });
  expect(tasks).toContainEqual(
    expect.objectContaining({
      id: "sub",
      status: "running",
      background: true,
      session: "ses_child1",
    }),
  );
  expect(tasks.at(-1)).toMatchObject({
    id: "sub",
    status: "done",
    background: true,
    session: "ses_child1",
  });
});

test("a finished background hold is remembered for the agent's own next step", () => {
  const mapper = createAcpEventMapper(() => {}, "Hold", createBackgroundHoldDialect());
  expect(mapper.hadBackground).toBe(false);
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "bg",
    title: "Agent",
    status: "pending",
  });
  expect(mapper.hadBackground).toBe(true);
  expect(mapper.pendingBackground).toBe(1);
  mapper.finish();
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "bg",
    title: "Agent",
    status: "completed",
  });
  // The hold is gone, but the agent may still answer the report: the run must not forget it.
  expect(mapper.pendingBackground).toBe(0);
  expect(mapper.hadBackground).toBe(true);
});

test("a soft hold keeps the process but does not ask for a follow-up step", () => {
  const mapper = createAcpEventMapper(
    () => {},
    "Kimi",
    extendPlainDialect({
      call(update, id) {
        return update.title === "Agent"
          ? [{ id, status: "running", background: true, hold: false, tool: id }]
          : [];
      },
    }),
  );
  mapper.handleUpdate("s", { sessionUpdate: "tool_call", toolCallId: "soft", title: "Agent" });
  expect(mapper.pendingBackground).toBe(0);
  expect(mapper.hadBackground).toBe(false);
});

test("opencode background command is a task that its call does not end", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "sh",
    title: "shell",
    kind: "execute",
    status: "pending",
    rawInput: {},
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sh",
    status: "in_progress",
    title: "sleep 20",
    rawInput: { background: true, command: "sleep 20" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sh",
    status: "completed",
    content: [],
  });
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks).toEqual([
    {
      id: "sh",
      kind: "shell",
      title: "sleep 20",
      status: "running",
      background: true,
      untracked: true,
      tool: "sh",
    },
  ]);
});

test("codex subagent start and completion calls drive one task", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  const input = (activityKind) => ({ agentThreadId: "th1", agentPath: "/root/date", activityKind });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "a",
    kind: "other",
    title: "Start subagent date",
    status: "in_progress",
    rawInput: input("started"),
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "a",
    status: "completed",
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "b",
    kind: "other",
    title: "Complete subagent date",
    status: "in_progress",
    rawInput: input("completed"),
  });
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks).toEqual([
    { id: "th1", kind: "agent", title: "date", status: "running", background: false, tool: "a" },
    { id: "th1", status: "done" },
  ]);
});

const exec = (id) => ({
  sessionUpdate: "tool_call",
  toolCallId: id,
  kind: "execute",
  title: "sleep 25",
  status: "in_progress",
  content: [{ type: "terminal", terminalId: id }],
  rawInput: { command: "sleep 25" },
});

test("codex terminal command left open when the answer ends is a background task", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.handleUpdate("s", exec("e1"));
  mapper.handleUpdate("s", exec("e2"));
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "e2",
    status: "completed",
  });
  expect(events.filter(([type]) => type === "task")).toEqual([]);
  mapper.finish();
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks).toEqual([
    {
      id: "e1",
      kind: "shell",
      title: "sleep 25",
      status: "running",
      background: true,
      untracked: true,
      tool: "e1",
    },
  ]);
});

test("a terminal command that the agent moved on from ends as a finished task", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.handleUpdate("s", exec("e1"));
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "started" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "e1",
    status: "completed",
  });
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks.map((task) => task.status)).toEqual(["running", "done"]);
});

test("a finished background command reports its exit status instead of staying without a result", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.handleUpdate("s", exec("e1"));
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "started" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "e1",
    name: "exec_command",
    status: "failed",
    _meta: { terminal_exit: { exit_code: 1, signal: null, terminal_id: "e1" } },
  });
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks.at(-1)).toEqual({
    id: "e1",
    status: "error",
    summary: "Код выхода 1",
  });
  expect(events.at(-1)[1]).toMatchObject({ id: "e1", error: "Код выхода 1" });
});

test("without a dialect the extensions of other agents change nothing", () => {
  const events = [];
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "Other");
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "sub",
    title: "subagent",
    kind: "think",
    status: "pending",
    rawInput: { agent: "explore", description: "x", background: true, command: "sleep" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "ses_c:1",
    title: "x: shell",
    status: "pending",
    rawInput: {},
    _meta: child,
  });
  mapper.finish();
  expect(events.filter(([type]) => type === "task")).toEqual([]);
  expect(events.find(([, data]) => data.id === "ses_c:1")[1]).toMatchObject({ name: "x: shell" });
  expect(events.find(([, data]) => data.id === "ses_c:1")[1].parent).toBeUndefined();
});

test("replaying an opencode session nests subagent calls and drops their text", () => {
  const collector = createAcpReplayCollector("opencode", "s", createOpencodeDialect());
  collector.handleUpdate({
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "go" },
  });
  collector.handleUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "sub",
    title: "subagent",
    kind: "think",
    status: "pending",
    rawInput: {},
  });
  collector.handleUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "sub",
    status: "in_progress",
    rawInput: { agent: "explore", description: "List files" },
  });
  collector.handleUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "ses_c:1",
    title: "List files: shell",
    kind: "execute",
    status: "pending",
    rawInput: {},
    _meta: child,
  });
  collector.handleUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "inner" },
    _meta: child,
  });
  collector.handleUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "done" },
  });
  const answer = collector.turns.at(-1);
  expect(answer.text).toBe("done");
  expect(answer.tools.find((tool) => tool.id === "ses_c:1")).toMatchObject({
    name: "shell",
    parent: "sub",
  });
});

test("opencode unwraps the subagent result when nothing was said", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "sub",
    title: "subagent",
    status: "pending",
    rawInput: {},
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sub",
    status: "in_progress",
    rawInput: { agent: "explore", description: "d" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sub",
    status: "completed",
    content: [
      {
        type: "content",
        content: {
          type: "text",
          text: '<subagent sessionID="x" state="completed">\n42\n</subagent>',
        },
      },
    ],
  });
  expect(events.filter(([type]) => type === "task").at(-1)[1]).toMatchObject({
    status: "done",
    summary: "42",
  });
});

test("opencode provider retries become a visible retrying status", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  const nextRetryAt = new Date(Date.now() + 5000).toISOString();
  mapper.handleUpdate("s", {
    sessionUpdate: "session_info_update",
    _meta: {
      "opencode/retry": {
        attempt: 2,
        nextRetryAt,
        error: { message: "Upstream request failed: [overloaded]", status: 429 },
      },
    },
  });

  expect(events.at(-1)[0]).toBe("status");
  expect(events.at(-1)[1]).toMatchObject({
    phase: "retrying",
    attempt: 1,
    message: "Upstream request failed: [overloaded]",
    provider: "OpenCode",
  });
  expect(events.at(-1)[1].delay).toBeGreaterThan(0);

  // The retry started: the chat goes back to its normal thinking status.
  mapper.handleUpdate("s", {
    sessionUpdate: "session_info_update",
    _meta: { "opencode/retry": null },
  });
  expect(events.at(-1)).toEqual(["status", { phase: "thinking", provider: "OpenCode", model: "" }]);
});

test("other agents' session info does not invent retries", () => {
  const events = [];
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "Other");
  mapper.handleUpdate("s", {
    sessionUpdate: "session_info_update",
    _meta: { "opencode/retry": { attempt: 2 } },
  });
  expect(events).toEqual([]);
});

test("a manual /compact shows its progress and the summary as the answer", () => {
  expect(isCompactCommand(" /compact ")).toBe(true);
  expect(isCompactCommand("/compact focus on tests")).toBe(true);
  expect(isCompactCommand("/compaction")).toBe(false);
  expect(isCompactCommand("/anything", [{ type: "command", name: "Compact" }])).toBe(true);
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
    { compactCommand: true },
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "compaction_update",
    compactionId: "c1",
    status: "in_progress",
  });
  expect(events.at(-1)).toEqual(["status", { phase: "compacting" }]);
  // Chunks stream the same summary that the completed update carries: keep them out of the chat.
  mapper.handleUpdate("s", {
    sessionUpdate: "compaction_summary_chunk",
    compactionId: "c1",
    content: { type: "text", text: "half" },
  });
  expect(events.filter(([type]) => type !== "status")).toEqual([]);
  mapper.handleUpdate("s", {
    sessionUpdate: "compaction_update",
    compactionId: "c1",
    status: "completed",
    summary: [{ type: "text", text: "## Сводка\n- сделано" }],
  });
  expect(events).toContainEqual(["text", { text: "## Сводка\n- сделано" }]);
  expect(events.at(-1)).toEqual(["status", { phase: "thinking", provider: "OpenCode", model: "" }]);
  expect(mapper.text).toBe("## Сводка\n- сделано");
});

test("an automatic compaction leaves a note and does not replace the answer", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "compaction_update",
    compactionId: "c2",
    status: "completed",
    summary: [{ type: "text", text: "long summary" }],
  });
  expect(events).toContainEqual(["input", { text: "Контекст сжат", inputId: "compaction:c2" }]);
  expect(mapper.text).toBe("");
});

test("opencode compaction markers of older builds are visible too", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
    { compactCommand: true },
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "session_info_update",
    _meta: { "opencode/compaction": { status: "started", messageId: "m1", reason: "manual" } },
  });
  expect(events.at(-1)).toEqual(["status", { phase: "compacting" }]);
  mapper.handleUpdate("s", {
    sessionUpdate: "session_info_update",
    _meta: { "opencode/compaction": { status: "completed", messageId: "m1", reason: "manual" } },
  });
  expect(events).toContainEqual(["text", { text: "Контекст сжат." }]);
});

test("a failed compaction is reported without failing the answer", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "OpenCode",
    createOpencodeDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "compaction_update",
    compactionId: "c3",
    status: "failed",
    error: { message: "provider overloaded" },
  });
  expect(events).toContainEqual([
    "input",
    { text: "Не удалось сжать контекст: provider overloaded", inputId: "compaction:c3" },
  ]);
  expect(events.some(([type]) => type === "error")).toBe(false);
});

test("replaying a compacted session marks where the context was compacted", () => {
  const collector = createAcpReplayCollector("opencode", "s", createOpencodeDialect());
  collector.handleUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "answer" },
  });
  collector.handleUpdate({
    sessionUpdate: "compaction_update",
    compactionId: "c4",
    status: "completed",
    summary: [{ type: "text", text: "long summary" }],
  });
  expect(collector.turns.at(-1).parts).toContainEqual({ type: "note", text: "Контекст сжат" });
});

test("tracked background tasks hold waitBackground until they end", async () => {
  const mapper = createAcpEventMapper(() => {}, "Test", createBackgroundHoldDialect());
  expect(mapper.pendingBackground).toBe(0);
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "bg1",
    title: "Agent",
    status: "pending",
  });
  expect(mapper.pendingBackground).toBe(1);
  mapper.finish();
  expect(mapper.pendingBackground).toBe(1);
  let released = false;
  const waiting = mapper.waitBackground().then(() => {
    released = true;
  });
  await Promise.resolve();
  expect(released).toBe(false);
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "bg1",
    title: "Agent",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "ok" } }],
  });
  expect(mapper.pendingBackground).toBe(0);
  await waiting;
  expect(released).toBe(true);
});

test("untracked background tasks do not hold the ACP connection", async () => {
  const dialect = extendPlainDialect({
    call(_update, id) {
      return [
        {
          id,
          kind: "shell",
          title: "sleep",
          status: "running",
          background: true,
          untracked: true,
          tool: id,
        },
      ];
    },
  });
  const mapper = createAcpEventMapper(() => {}, "Test", dialect);
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "u1",
    title: "shell",
    status: "pending",
  });
  expect(mapper.pendingBackground).toBe(0);
  await mapper.waitBackground();
});

test("waitBackground resolves immediately when abort fires", async () => {
  const mapper = createAcpEventMapper(() => {}, "Test", createBackgroundHoldDialect());
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "bg2",
    title: "Agent",
    status: "pending",
  });
  const abort = new AbortController();
  const waiting = mapper.waitBackground(abort.signal);
  abort.abort();
  await waiting;
  expect(mapper.pendingBackground).toBe(1);
});

/** A dialect whose agent prints a failed turn as an ordinary message chunk. */
function createPrintedErrorDialect() {
  return extendPlainDialect({
    streamError(_update, text) {
      const match = /^\n\nFAIL: (.+)$/.exec(text);
      return match
        ? {
            message: match[1],
            code: "printed",
            class: "transport_error",
            retryable: true,
          }
        : undefined;
    },
  });
}

test("an error-only answer becomes a failure with a retry when the answer ends", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (event, data) => events.push([event, data]),
    "Cursor",
    createPrintedErrorDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "\n\nFAIL: stream closed" },
  });
  expect(events).toStrictEqual([]);
  expect(mapper.text).toBe("");
  mapper.finish();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject([
    "error",
    {
      error: "stream closed",
      failure: { class: "transport_error", code: "printed", retryable: true },
    },
  ]);
});

test("a real answer after a printed error clears it", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (event, data) => events.push([event, data]),
    "Cursor",
    createPrintedErrorDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "\n\nFAIL: stream closed" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Ответ получен" },
  });
  expect(events).toStrictEqual([["text", { text: "Ответ получен" }]]);
  expect(mapper.text).toBe("Ответ получен");
  mapper.finish();
  expect(events.some(([event]) => event === "error")).toBe(false);
});

test("a printed error after the answer started fails the turn at once, once", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (event, data) => events.push([event, data]),
    "Cursor",
    createPrintedErrorDialect(),
  );
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Начало" },
  });
  mapper.handleUpdate("s", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "\n\nFAIL: stream closed" },
  });
  expect(events.map(([event]) => event)).toStrictEqual(["text", "error"]);
  expect(events[1][1]).toMatchObject({ error: "stream closed" });
  mapper.finish();
  expect(events.filter(([event]) => event === "error")).toHaveLength(1);
});

test("replay drops a failure the agent printed into the answer", () => {
  const replay = createAcpReplayCollector("cursor", "s", createPrintedErrorDialect());
  replay.handleUpdate({
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "вопрос" },
  });
  replay.handleUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "\n\nFAIL: stream closed" },
  });
  replay.handleUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Ответ получен" },
  });
  const assistant = replay.turns.at(-1);
  expect(assistant.text).toBe("Ответ получен");
});

test("live and replay decode the same ACP text, diff and raw output", () => {
  const events = [];
  const live = createAcpEventMapper((event, data) => events.push({ event, data }), "Test ACP");
  const replay = createAcpReplayCollector("test", "test-session");
  const updates = [
    { sessionUpdate: "agent_message_chunk", content: [{ text: "Part " }, { text: "one" }] },
    {
      sessionUpdate: "tool_call",
      toolCallId: "diff",
      title: "Edit",
      status: "completed",
      content: [
        { type: "content", content: { text: "Changed" } },
        { type: "diff", path: 42, oldText: "before", newText: "after" },
      ],
      rawOutput: "metadata",
    },
    {
      sessionUpdate: "tool_call",
      toolCallId: "raw",
      title: "Run",
      status: "completed",
      rawOutput: { exitCode: 0 },
    },
  ];
  for (const update of updates) {
    live.handleUpdate("test-session", update);
    replay.handleUpdate(update);
  }
  const [turn] = replay.turns;
  expect(turn.text).toBe(live.text);
  expect(turn.tools.map((tool) => tool.detail)).toEqual(
    events.filter(({ event }) => event === "tool-result").map(({ data }) => data.output),
  );
});

const modelChange = {
  sessionUpdate: "notice",
  severity: "warning",
  title:
    "This session was recorded with model `gpt-6.3-astra` but is resuming with `gpt-6.2-sol`. Consider switching back to `gpt-6.3-astra` as it may affect Codex performance.",
};

test("an ACP notice is shown apart from the answer", () => {
  const events = [];
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "Agent");
  mapper.handleUpdate("s", {
    sessionUpdate: "notice",
    severity: "_custom",
    title: " Config reloaded ",
    description: "",
  });
  mapper.handleUpdate("s", { sessionUpdate: "notice", severity: "error", title: "" });
  expect(events).toEqual([
    ["notice", { severity: "info", title: "Config reloaded", source: "Agent" }],
  ]);
  expect(mapper.text).toBe("");
});

test("notices held while the session opens are shown once the controls apply", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.holdNotices();
  mapper.handleUpdate("s", modelChange);
  mapper.handleUpdate("s", { sessionUpdate: "notice", severity: "warning", title: "Hook failed" });
  expect(events).toEqual([]);
  mapper.releaseNotices("gpt-6.3-astra");
  expect(events).toEqual([
    ["notice", { severity: "warning", title: "Hook failed", source: "Codex" }],
  ]);
});

test("Codex names the model the turn really runs on when it differs from the recorded one", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Codex",
    createCodexDialect(),
  );
  mapper.holdNotices();
  mapper.handleUpdate("s", modelChange);
  mapper.releaseNotices("gpt-6.1-terra[high]");
  expect(events).toEqual([
    [
      "notice",
      {
        severity: "warning",
        title: "Сессия начата на модели gpt-6.3-astra, продолжается на gpt-6.1-terra",
        description: "Смена модели посреди сессии может ухудшить ответы Codex.",
        source: "Codex",
      },
    ],
  ]);
});

test("a deprecated Codex feature names the config and the edit that fixes it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "codex-config-"));
  const config = join(dir, "config.toml");
  const notice = {
    severity: "warning",
    title: "`[features].memory_tool` is deprecated. Use `[features].memories` instead.",
    description:
      "Enable it with `--enable memories` or `[features].memories` in config.toml. See https://developers.openai.com/codex/config-basic#feature-flags for details.",
  };
  try {
    await writeFile(
      config,
      'model = "x"\n[features]\nmemories = true\nmemory_tool = true\n[tui]\nmemory_tool = 1\n',
    );
    expect(codexNotice(notice, "", config)).toEqual({
      severity: "warning",
      title: "Устаревший параметр [features].memory_tool в конфиге",
      description: `[features].memories уже задан в ${config}: удалите строку «memory_tool = true» из секции [features].`,
    });
    await writeFile(config, "[features]\nmemory_tool = true # old\n");
    expect(codexNotice(notice, "", config).description).toBe(
      `В ${config} в секции [features] замените строку «memory_tool = true» на «memories = true».`,
    );
    await rm(config);
    expect(codexNotice(notice, "", config).description).toContain(".codex/config.toml проекта");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a subagent task inherits the session model when the tool does not name one", () => {
  const events = [];
  const dialect = extendPlainDialect({
    call(_update, id) {
      return [
        {
          id,
          kind: "agent",
          title: "Explore src",
          status: "running",
          background: false,
          subagent: "explore",
          tool: id,
        },
      ];
    },
  });
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "Grok", dialect);
  mapper.setRun({ model: "grok-4.7", params: "high · fast" });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "Task",
    rawInput: { description: "Explore src", subagentType: "explore" },
  });
  expect(events.find(([type]) => type === "task")?.[1]).toMatchObject({
    id: "t1",
    subagent: "explore",
    model: "grok-4.7",
    params: "high · fast",
  });
});

test("a subagent's own model and effort win over the parent session", () => {
  const events = [];
  const dialect = extendPlainDialect({
    call(_update, id) {
      return [
        {
          id,
          kind: "agent",
          title: "Audit",
          status: "running",
          background: false,
          subagent: "research",
          tool: id,
        },
      ];
    },
  });
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "Grok", dialect);
  mapper.setRun({ model: "parent", params: "low" });
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t2",
    title: "spawn_subagent",
    rawInput: { subagent_type: "research", model: "grok-4.6", reasoning_effort: "xhigh" },
  });
  expect(events.find(([type]) => type === "task")?.[1]).toMatchObject({
    model: "grok-4.6",
    params: "xhigh",
    subagent: "research",
  });
});

test("explicit subagent model or disabled knobs do not inherit parent params, and follow-up patches keep the child run", () => {
  const events = [];
  const dialect = extendPlainDialect({
    call(_update, id) {
      return [
        {
          id,
          kind: "agent",
          title: "Check",
          status: "running",
          background: false,
          subagent: "explore",
          tool: id,
        },
      ];
    },
    end(_update, id) {
      return [
        {
          id,
          kind: "agent",
          title: "Check",
          status: "running",
          background: true,
          tool: id,
        },
      ];
    },
  });
  const mapper = createAcpEventMapper((type, data) => events.push([type, data]), "Grok", dialect);
  mapper.setRun({ model: "opus", params: "xhigh · fast" });

  // Explicit model without knobs: does not inherit parent's xhigh · fast.
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "Task",
    rawInput: { model: "haiku" },
  });
  // Follow-up agent patch without rawInput: must not stamp parent's opus / xhigh · fast.
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
  });
  // Explicit off knob without model: inherits model, but not parent's params.
  mapper.handleUpdate("s", {
    sessionUpdate: "tool_call",
    toolCallId: "t2",
    title: "Task",
    rawInput: { reasoning_effort: "off", fast: false },
  });

  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  const t1Open = tasks[0];
  const t1FollowUp = tasks.find((t) => t.id === "t1" && t.background === true);
  const t2Open = tasks.find((t) => t.id === "t2");
  expect(t1Open.model).toBe("haiku");
  expect(t1Open.params).toBeUndefined();
  expect(t1FollowUp.model).toBeUndefined();
  expect(t1FollowUp.params).toBeUndefined();
  expect(t2Open.model).toBe("opus");
  expect(t2Open.params).toBeUndefined();
});

test("ACP mapper and replay isolate updates from child sessions", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Grok",
    undefined,
    {
      sessionId: () => "ses-parent",
    },
  );
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "parent thought" },
  });
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "child 1 thought" },
  });
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "child 1 text" },
  });
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "usage_update",
    used: 500,
    size: 1000,
  });
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "available_commands_update",
    availableCommands: [{ name: "child-only" }],
  });
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "parent answer" },
  });

  expect(mapper.text).toBe("parent answer");
  expect(events.filter(([type]) => type === "thought").map(([, data]) => data.text)).toEqual([
    "parent thought",
  ]);
  expect(events.filter(([type]) => type === "context")).toEqual([]);
  expect(events.filter(([type]) => type === "commands")).toEqual([]);

  const replay = createAcpReplayCollector("cursor", "ses-parent");
  replay.handleUpdate(
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "user prompt" } },
    "ses-parent",
  );
  replay.handleUpdate(
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "subagent prompt" } },
    "ses-child-1",
  );
  replay.handleUpdate(
    { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "child thought" } },
    "ses-child-1",
  );
  replay.handleUpdate(
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "child answer" } },
    "ses-child-1",
  );
  replay.handleUpdate(
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "main answer" } },
    "ses-parent",
  );
  expect(replay.turns.map((turn) => [turn.role, turn.text])).toEqual([
    ["user", "user prompt"],
    ["assistant", "main answer"],
  ]);
  expect(replay.turns[1].parts?.filter((part) => part.type === "thought") ?? []).toEqual([]);
});
