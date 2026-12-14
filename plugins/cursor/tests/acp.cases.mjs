import { expect, test } from "vite-plus/test";
import { createCursorDialect } from "../src/dialect.ts";
import { showCursorImage } from "../src/images.ts";
import { createAgents, grokProgram } from "../src/index.ts";
import { cursorShellCommand } from "../src/permission.ts";
import { createAcpEventMapper } from "../../../packages/server/modules/agents/acp/acp-events.ts";
import { decidePermission } from "../../../packages/server/modules/agents/acp/acp-permission.ts";
import { createCursorPlan } from "../src/plan.ts";
import { effortsFromModelMeta, normalizeGrokControls } from "../src/controls.ts";
import { normalizeCursorSelection } from "../src/selection.ts";
import { reportCursorTask } from "../src/task.ts";
import { updateCursorTodos } from "../src/todos.ts";
import {
  controlsFromSession,
  resolveSessionControls,
} from "../../../packages/server/modules/agents/acp/acp-controls.ts";
import {
  extendPlainDialect,
  inputOf,
  isOver,
  shorten,
} from "../../../packages/server/modules/agents/acp/index.ts";

/** The runtime a trusted plugin receives: the real ACP helpers, a stub backend factory. */
const testApi = (createAcpBackend = (program) => program) => ({
  version: 1,
  createAcpBackend,
  acp: { extendPlainDialect, inputOf, isOver, shorten },
});

const extensionNames = [
  "cursor/ask_question",
  "cursor/create_plan",
  "cursor/generate_image",
  "cursor/task",
  "cursor/update_todos",
];

test("Grok's ACP-compatible program asks for the parameterized picker", () => {
  const program = grokProgram(testApi());
  expect(program.clientCapabilities).toEqual({
    subagents: {},
    _meta: { parameterizedModelPicker: true },
  });
  expect(program.normalizeControls).toBeTypeOf("function");
  expect(Object.keys(program.extensions).sort()).toEqual(extensionNames);
});

test("Grok normalizeControls attaches per-model efforts from _meta", () => {
  expect(
    effortsFromModelMeta({
      supportsReasoningEffort: true,
      reasoningEffort: "high",
      reasoningEfforts: [
        { id: "low", value: "low", label: "Low" },
        { id: "high", label: "High", default: true },
        { id: "max", value: "max", label: "Max", description: null },
      ],
    }),
  ).toMatchObject({
    current: "high",
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
      { value: "max", name: "Max" },
    ],
  });
  expect(effortsFromModelMeta({ supportsReasoningEffort: false })).toEqual({ options: [] });

  const session = {
    models: {
      currentModelId: "default",
      availableModels: [
        { modelId: "default", name: "Auto", _meta: { agentType: "grok-build" } },
        {
          modelId: "grok-4.7",
          name: "Grok 4.7",
          _meta: {
            supportsReasoningEffort: true,
            reasoningEffort: "high",
            reasoningEfforts: [
              { id: "low", value: "low", label: "Low" },
              { id: "high", value: "high", label: "High", default: true },
            ],
          },
        },
      ],
    },
    configOptions: [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "default",
        options: [
          { value: "default", name: "Auto" },
          { value: "grok-4.7", name: "Grok 4.7" },
        ],
      },
      {
        id: "fast",
        name: "Fast",
        type: "select",
        currentValue: "false",
        options: [
          { value: "true", name: "On" },
          { value: "false", name: "Off" },
        ],
      },
    ],
  };
  const plain = controlsFromSession(session);
  expect(plain.find((control) => control.id === "fast")?.category).toBe("other");
  const grok = resolveSessionControls(session, normalizeGrokControls);
  expect(grok.map((control) => [control.id, control.category])).toStrictEqual([
    ["model", "model"],
    ["fast", "flag"],
  ]);
  expect(grok[0].options.find((option) => option.value === "grok-4.7")?.efforts).toEqual([
    { value: "low", name: "Low" },
    { value: "high", name: "High" },
  ]);
  expect(grok[0].options.find((option) => option.value === "default")?.efforts).toBeUndefined();

  const withEffort = resolveSessionControls(
    {
      models: {
        currentModelId: "grok-4.7",
        availableModels: [
          {
            modelId: "grok-4.7",
            name: "Grok 4.7",
            _meta: {
              supportsReasoningEffort: true,
              reasoningEffort: "medium",
              reasoningEfforts: ["low", "medium", "high"],
            },
          },
        ],
      },
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          type: "select",
          currentValue: "grok-4.7",
          options: [{ value: "grok-4.7", name: "Grok 4.7" }],
        },
      ],
    },
    normalizeGrokControls,
  );
  expect(withEffort.find((control) => control.category === "effort")).toMatchObject({
    id: "reasoning_effort",
    current: "medium",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  });

  // When set_config_option omits `models`, normalizeGrokControls still synthesizes effort from
  // preserved per-model `efforts` after switching from Auto to a reasoning model.
  const afterSwitch = normalizeGrokControls(
    grok.map((control) => (control.id === "model" ? { ...control, current: "grok-4.7" } : control)),
    {},
  );
  expect(afterSwitch.find((control) => control.category === "effort")).toMatchObject({
    id: "reasoning_effort",
    current: "high",
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  });
});

test("the plugin contributes exactly the Grok backend with its five extensions", () => {
  const backends = createAgents(testApi());
  expect(backends).toHaveLength(1);
  const [backend] = backends;
  expect(backend.id).toBe("cursor");
  expect(backend.label).toBe("Grok");
  expect(backend.command).toBe("agent");
  expect(backend.args).toEqual(["agent", "stdio"]);
  expect(backend.terminal).toEqual({ executable: "agent" });
  expect(backend.dialect).toBeTypeOf("function");
  expect(Object.keys(backend.extensions).sort()).toEqual(extensionNames);
  expect(backend.plan).toEqual({ tools: ["create_plan", "update_todos"] });
});

test("an older combined model id splits into knobs once the catalog lists the base id", () => {
  const controls = [
    {
      id: "model",
      category: "model",
      name: "Model",
      current: "grok-4.6",
      options: [{ value: "grok-4.6", name: "Grok 4.6" }],
      via: "config",
    },
    {
      id: "fast",
      category: "flag",
      name: "Fast",
      current: "false",
      options: [
        { value: "true", name: "On" },
        { value: "false", name: "Off" },
      ],
      via: "config",
    },
    {
      id: "effort",
      category: "effort",
      name: "Effort",
      current: "low",
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
      via: "config",
    },
  ];
  expect(normalizeCursorSelection({ model: "grok-4.6[effort=high,fast=true]" }, controls)).toEqual({
    model: "grok-4.6",
    effort: "high",
    fast: "true",
  });
  // Variants mode still lists the combined id: leave the stored value as is.
  expect(
    normalizeCursorSelection({ model: "grok-4.6[effort=high,fast=true]" }, [
      {
        ...controls[0],
        options: [{ value: "grok-4.6[effort=high,fast=true]", name: "Grok 4.6" }],
      },
    ]),
  ).toEqual({ model: "grok-4.6[effort=high,fast=true]" });
  expect(normalizeCursorSelection({ model: "grok-4.6", fast: "false" }, controls)).toMatchObject({
    model: "grok-4.6",
    fast: "false",
  });
});

test("create_plan asks to accept and update_todos merge into the last list", async () => {
  const events = [];
  const asked = [];
  const options = {
    chat: "c1",
    emit: (event, data) => events.push([event, data]),
    ask: async (request) => {
      asked.push(request);
      return { plan: ["accept"] };
    },
  };
  expect(
    await createCursorPlan(options, {
      toolCallId: "p1",
      name: "План",
      overview: "Сделать",
      todos: [{ id: "t1", content: "one", status: "pending" }],
    }),
  ).toEqual({ outcome: { outcome: "accepted" } });
  expect(asked[0].title).toBe("План");
  expect(events[0]).toMatchObject(["tool", { name: "create_plan" }]);

  events.length = 0;
  await updateCursorTodos(
    { ...options, ask: undefined },
    {
      toolCallId: "u1",
      merge: true,
      todos: [{ id: "t2", content: "two", status: "in_progress" }],
    },
  );
  const input = events[0][1].input;
  expect(input.todos.map((item) => item.id)).toEqual(["t1", "t2"]);
});

test("generate_image and task extensions emit chat events, not protocol names outside the adapter", async () => {
  const events = [];
  const emit = (event, data) => events.push([event, data]);
  await showCursorImage(
    { emit },
    { toolCallId: "img", description: "cat", filePath: "/tmp/cat.png" },
  );
  expect(events[0]).toEqual(["text", { text: "\n\n![cat](/tmp/cat.png)\n" }]);
  events.length = 0;
  await reportCursorTask(
    { emit },
    {
      toolCallId: "task-1",
      description: "Explore",
      prompt: "look around",
      subagentType: "explore",
      model: "grok-4.7",
      reasoning_effort: "high",
      fast: true,
      durationMs: 12,
    },
  );
  expect(events[0][0]).toBe("task");
  expect(events[0][1]).toMatchObject({
    id: "task-1",
    kind: "agent",
    title: "Explore",
    status: "done",
    subagent: "explore",
    model: "grok-4.7",
    params: "high · fast",
    durationMs: 12,
  });
});

test("a failure Cursor printed into the answer becomes a retriable transport error", () => {
  const dialect = createCursorDialect(testApi());
  const failure = dialect.streamError(
    { sessionUpdate: "agent_message_chunk" },
    "\n\nError: RetriableError: [internal] Stream closed with error code NGHTTP2_INTERNAL_ERROR",
  );
  expect(failure).toMatchObject({
    class: "transport_error",
    code: "cursor_retriable",
    retryable: true,
  });
  expect(failure.message).toContain("NGHTTP2_INTERNAL_ERROR");
  expect(failure.message).toContain("Grok потерял соединение");
});

test("Cursor's printed failures distinguish login, rejection and ordinary answers", () => {
  const dialect = createCursorDialect(testApi());
  expect(
    dialect.streamError({ sessionUpdate: "agent_message_chunk" }, "\n\nPlease sign in to continue"),
  ).toMatchObject({ class: "permission_error", retryable: false });
  expect(
    dialect.streamError(
      { sessionUpdate: "agent_message_chunk" },
      "\n\nError: [unauthenticated] Backend rejected authentication",
    ),
  ).toMatchObject({ class: "permission_error", retryable: false });
  expect(
    dialect.streamError(
      { sessionUpdate: "agent_message_chunk" },
      "\n\nError: NonRetriableError: Context window exceeded",
    ),
  ).toMatchObject({ code: "cursor_non_retriable", retryable: false });
  expect(
    dialect.streamError({ sessionUpdate: "agent_message_chunk" }, "Реализован режим Zen"),
  ).toBeUndefined();
  // A model answer that starts with the word error is not Cursor's printed failure.
  expect(
    dialect.streamError(
      { sessionUpdate: "agent_message_chunk" },
      "Error: это часть ответа, а не сбой",
    ),
  ).toBeUndefined();
});

test("Cursor's dialect starts and closes a task from a subagent tool call, ignoring shell commands", () => {
  const dialect = createCursorDialect(testApi());
  // Shell commands with a `description` must never be misclassified as subagent tasks.
  expect(
    dialect.call(
      {
        sessionUpdate: "tool_call",
        title: "run_terminal_command",
        rawInput: { command: "ls -la .samples", description: "List .samples repos" },
        _meta: { "x.ai/tool": { name: "run_terminal_command", kind: "execute" } },
      },
      "sh1",
    ),
  ).toEqual([]);

  const patches = dialect.call(
    {
      sessionUpdate: "tool_call",
      title: "Task",
      rawInput: { description: "Explore src", prompt: "find it", subagentType: "explore" },
    },
    "t1",
  );
  expect(patches[0]).toMatchObject({
    id: "t1",
    kind: "agent",
    title: "Explore src",
    subagent: "explore",
    status: "running",
  });
  expect(
    dialect.tool({
      title: "Read",
      parentToolCallId: "t1",
    }),
  ).toEqual({ name: "Read", parent: "t1" });
  expect(dialect.inner({ parentToolCallId: "t1" })).toBe(true);

  expect(dialect.end({ status: "completed" }, "t1", "Found 3 files")).toEqual([
    { id: "t1", status: "done", summary: "Found 3 files", tool: "t1" },
  ]);

  // Grok Build `spawn_subagent` with snake_case `subagent_type` also opens and closes cleanly.
  const grokSub = dialect.call(
    {
      sessionUpdate: "tool_call",
      title: "spawn_subagent",
      rawInput: { description: "Audit deps", prompt: "check lockfile", subagent_type: "research" },
    },
    "t2",
  );
  expect(grokSub[0]).toMatchObject({
    id: "t2",
    kind: "agent",
    title: "Audit deps",
    subagent: "research",
    status: "running",
  });
  expect(dialect.finish()).toEqual([{ id: "t2", status: "done" }]);
});

test("Grok Build backgrounded shell commands stay tracked until awaited or killed", () => {
  const dialect = createCursorDialect(testApi());
  const bgId = "call-bg-1";
  const started = dialect.end(
    {
      sessionUpdate: "tool_call_update",
      kind: "execute",
      status: "completed",
      rawInput: { command: "git fetch --all", description: "Fetch all samples" },
      rawOutput: {
        type: "BackgroundTaskStarted",
        task_id: bgId,
        task_type: "bash",
        status: "running",
        command: "git fetch --all",
        summary: "Command moved to background",
      },
    },
    bgId,
    "Command moved to background",
  );
  expect(started).toEqual([
    {
      id: bgId,
      kind: "shell",
      title: "Fetch all samples",
      status: "running",
      background: true,
      hold: false,
      tool: bgId,
    },
  ]);

  // Await timing out while still running must not close the background task.
  dialect.call(
    {
      sessionUpdate: "tool_call",
      title: "get_command_or_subagent_output",
      rawInput: { task_ids: [bgId], timeout_ms: 300000 },
    },
    "wait-1",
  );
  expect(
    dialect.end(
      { status: "completed", rawInput: { task_ids: [bgId] } },
      "wait-1",
      "still running after 371733ms",
    ),
  ).toEqual([]);

  // Completing the await with real output marks the background task done.
  dialect.call(
    {
      sessionUpdate: "tool_call",
      title: "get_command_or_subagent_output",
      rawInput: { task_ids: [bgId], timeout_ms: 600000 },
    },
    "wait-2",
  );
  expect(dialect.end({ status: "completed" }, "wait-2", "all repos fetched")).toEqual([
    { id: bgId, status: "done", summary: "all repos fetched" },
  ]);

  // Killing a backgrounded task marks it stopped.
  const bgId2 = "call-bg-2";
  dialect.end(
    {
      kind: "execute",
      status: "completed",
      rawInput: { command: "sleep 999" },
      rawOutput: { type: "BackgroundTaskStarted", task_id: bgId2, task_type: "bash" },
    },
    bgId2,
    "",
  );
  dialect.call(
    {
      sessionUpdate: "tool_call",
      title: "kill_command_or_subagent",
      rawInput: { task_id: bgId2 },
    },
    "kill-1",
  );
  expect(dialect.end({ status: "completed" }, "kill-1", "killed")).toEqual([
    { id: bgId2, status: "stopped" },
  ]);
});

test("Grok Build Bash rawOutput streams incremental deltas without duplicating prior output", () => {
  const dialect = createCursorDialect(testApi());
  expect(
    dialect.outputChunk({
      toolCallId: "sh1",
      rawOutput: { type: "Bash", output_for_prompt: "line 1\n" },
    }),
  ).toBe("line 1\n");
  expect(
    dialect.outputChunk({
      toolCallId: "sh1",
      rawOutput: { type: "Bash", output_for_prompt: "line 1\n" },
    }),
  ).toBe("");
  expect(
    dialect.outputChunk({
      toolCallId: "sh1",
      rawOutput: { type: "Bash", output_for_prompt: "line 1\nline 2\n" },
    }),
  ).toBe("line 2\n");
  // Byte-array fallback when output_for_prompt is absent.
  expect(
    dialect.outputChunk({
      toolCallId: "sh2",
      rawOutput: { type: "Bash", output: [111, 107, 10] },
    }),
  ).toBe("ok\n");
});

test("Grok's subagent permission passes its metadata prompt to the judge", async () => {
  const program = grokProgram(testApi());
  const input = {
    variant: "Task",
    description: "Analyze repositories",
    prompt: "Read the public repositories and summarize their plugin APIs",
    run_in_background: false,
  };
  let request;
  const result = await decidePermission(
    {
      approve: async (value) => {
        request = value;
        return true;
      },
    },
    {
      toolCall: {
        kind: "other",
        title: input.description,
        _meta: { "x.ai/tool": { name: "spawn_subagent" } },
      },
      options: [{ optionId: "allow-once", kind: "allow_once" }],
      _meta: { subagentDescription: input.description, subagentInput: input },
    },
    program.shellCommand,
    program.id,
    program.permissionInput,
  );
  expect(result).toStrictEqual({ outcome: { outcome: "selected", optionId: "allow-once" } });
  expect(request).toMatchObject({ tool: "other", title: input.description, input });
});

test("Cursor's adapter reads the shell command from its backtick title", async () => {
  expect(cursorShellCommand({ title: "`docker ps -a`" })).toBe("docker ps -a");
  expect(cursorShellCommand({ title: "Execute `git fetch --tags`" })).toBe("git fetch --tags");
  expect(cursorShellCommand({ title: "Execute `echo a\necho b`" })).toBe("echo a\necho b");
  expect(cursorShellCommand({ title: "Bash", rawInput: { command: "pwd" } })).toBe("pwd");
  expect(cursorShellCommand({ title: "Bash" })).toBe("");
  expect(cursorShellCommand({ title: "`" })).toBe("");
  expect(cursorShellCommand({})).toBe("");

  const program = grokProgram(testApi());
  let request;
  const result = await decidePermission(
    {
      approve: async (value) => {
        request = value;
        return true;
      },
    },
    {
      toolCall: {
        kind: "execute",
        title: "`docker ps -a`",
        content: [
          { type: "content", content: { type: "text", text: "Not in allowlist: docker ps" } },
        ],
      },
      options: [{ optionId: "allow", kind: "allow_once" }],
    },
    program.shellCommand,
  );
  expect(result).toStrictEqual({ outcome: { outcome: "selected", optionId: "allow" } });
  expect(request).toMatchObject({
    tool: "bash",
    title: "Выполнить команду в оболочке",
    input: { command: "docker ps -a" },
    detail: "$ docker ps -a\n\nNot in allowlist: docker ps",
  });
});

test("Grok parallel subagents bound via child sessionId stay out of the parent stream", () => {
  const events = [];
  const mapper = createAcpEventMapper(
    (type, data) => events.push([type, data]),
    "Grok",
    createCursorDialect(testApi()),
    { sessionId: () => "ses-parent" },
  );

  // Parent spawns two parallel subagents.
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "tool_call",
    toolCallId: "sub-1",
    title: "spawn_subagent",
    rawInput: { description: "Analyze A", prompt: "check A" },
  });
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "tool_call",
    toolCallId: "sub-2",
    title: "spawn_subagent",
    rawInput: { description: "Analyze B", prompt: "check B" },
  });

  // Grok opens each child session with user_message_chunk carrying _meta.taskCallId.
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "check A" },
    _meta: { taskCallId: "sub-1", messageId: "subagent-task-sub-1" },
  });
  mapper.handleUpdate("ses-child-2", {
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "check B" },
    _meta: { taskCallId: "sub-2", messageId: "subagent-task-sub-2" },
  });

  // Interleaved thoughts, tools and message chunks from both child sessions.
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "thinking A" },
  });
  mapper.handleUpdate("ses-child-2", {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "thinking B" },
  });
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "tool_call",
    toolCallId: "c1-t1",
    title: "read_file",
    kind: "read",
    rawInput: { path: "a.ts" },
  });
  mapper.handleUpdate("ses-child-2", {
    sessionUpdate: "tool_call",
    toolCallId: "c2-t1",
    title: "grep",
    kind: "search",
    rawInput: { pattern: "foo" },
  });
  mapper.handleUpdate("ses-child-1", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "ALPHA" },
  });
  mapper.handleUpdate("ses-child-2", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "BETA" },
  });

  // Both subagents complete, then parent writes the final answer.
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sub-1",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "done A" } }],
  });
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "tool_call_update",
    toolCallId: "sub-2",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "done B" } }],
  });
  mapper.handleUpdate("ses-parent", {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Итог по A и B" },
  });

  expect(mapper.text).toBe("Итог по A и B");
  expect(events.filter(([type]) => type === "thought")).toEqual([]);
  expect(events.find(([type, data]) => type === "tool" && data.id === "c1-t1")[1]).toMatchObject({
    name: "read_file",
    parent: "sub-1",
  });
  expect(events.find(([type, data]) => type === "tool" && data.id === "c2-t1")[1]).toMatchObject({
    name: "grep",
    parent: "sub-2",
  });
  const tasks = events.filter(([type]) => type === "task").map(([, data]) => data);
  expect(tasks).toContainEqual({ id: "sub-1", tools: 1, lastTool: "read_file" });
  expect(tasks).toContainEqual({ id: "sub-2", tools: 1, lastTool: "grep" });
  expect(tasks).toContainEqual({ id: "sub-1", summary: "ALPHA" });
  expect(tasks).toContainEqual({ id: "sub-2", summary: "BETA" });
  expect(tasks).toContainEqual({
    id: "sub-1",
    status: "done",
    summary: "done A",
    tools: 1,
    tool: "sub-1",
  });
  expect(tasks).toContainEqual({
    id: "sub-2",
    status: "done",
    summary: "done B",
    tools: 1,
    tool: "sub-2",
  });
});
