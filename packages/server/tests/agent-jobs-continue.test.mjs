import { attachEventStream } from "../modules/events/index.ts";
import { claimIdeCommand, completeIdeCommand } from "../modules/ide/index.ts";
import { buildContinuationCommands } from "../modules/agent/jobs-commands.ts";
import { routes as agentRoutes } from "../routes/api/agent.ts";
import "../../../tests/helpers/builtins.mjs";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { registerBuiltinAgentFeatures } from "../app/features.ts";
import { registerBuiltinWidgetDefinitions } from "../app/widgets.ts";
import { setFeatureAgent } from "../modules/agent-features/index.ts";
import {
  cancelRun,
  createWorktree,
  handleAgentRun,
  startJob,
  followUpJob,
  startJobContinuation,
  stopJobContinuation,
  canChatContinueJobs,
  continueJobChat,
  jobContinuationPrompt,
  readAgentHistory,
  registerAgentBackend,
  shouldContinueJobChat,
  unregisterAgentBackend,
  writeAgentHistory,
} from "../modules/agent/index.ts";
import { getRequestOrigin, withRequestOrigin } from "../modules/access/index.ts";
import { updateProjects } from "../modules/projects/index.ts";
import { ensureIdeMcpToken } from "../modules/ide/index.ts";
import { routes } from "../routes/api/ide/commands.ts";
import { closeHistoryStore } from "../modules/agent/history-store.ts";
import { enqueueContinuation, pendingKeys } from "../modules/agent/jobs-continuation-store.ts";
import { git } from "../modules/agent/worktrees.ts";
import { publicJob, saveJob } from "../modules/agent/jobs-store.ts";

registerBuiltinWidgetDefinitions();
registerBuiltinAgentFeatures();

let previousDataHome;
let workdir;

beforeEach(async () => {
  previousDataHome = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = await mkdtemp(join(tmpdir(), "projector-job-continue-"));
  workdir = await mkdtemp(join(tmpdir(), "projector-job-cwd-"));
  await updateProjects((projects) => projects.push({ id: "p1", path: workdir, commands: [] }));
});

afterEach(async () => {
  stopJobContinuation();
  closeHistoryStore();
  await rm(workdir, { recursive: true, force: true });
  await rm(process.env.XDG_DATA_HOME, { recursive: true, force: true });
  if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previousDataHome;
});

const jobOf = (extra = {}) => ({
  id: "aaaaaaaaaaaa",
  backend: "codex",
  task: "Починить guard",
  projectId: "p1",
  cwd: workdir,
  messageId: "msg-1",
  unattended: false,
  status: "done",
  rev: 1,
  createdAt: Date.now(),
  endedAt: Date.now(),
  result: "Готово",
  files: [],
  pending: [],
  origin: "chat-1",
  ...extra,
});

async function waitUntil(check, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Ожидание не завершилось вовремя");
}

describe("server-side job continuation", () => {
  it("filters eligible jobs and deduplicates by messageId", () => {
    expect(shouldContinueJobChat(jobOf())).toBe(true);
    expect(shouldContinueJobChat(jobOf({ status: "error", error: "boom" }))).toBe(true);
    expect(shouldContinueJobChat(jobOf({ status: "stopped" }))).toBe(false);
    expect(shouldContinueJobChat(jobOf({ status: "running" }))).toBe(false);
    expect(shouldContinueJobChat(jobOf({ origin: undefined }))).toBe(false);
    expect(shouldContinueJobChat(jobOf({ origin: "workflow:run-1" }))).toBe(false);
    expect(shouldContinueJobChat(jobOf({ botId: "bot-1" }))).toBe(false);
    expect(shouldContinueJobChat(jobOf({ continuedMessageId: "msg-1" }))).toBe(false);
    expect(shouldContinueJobChat(jobOf({ messageId: "msg-2", continuedMessageId: "msg-1" }))).toBe(
      true,
    );
  });

  it("checks built-in status and IDE MCP feature on the server", async () => {
    expect(await canChatContinueJobs("projector")).toBe(true);
    expect(await canChatContinueJobs("projector", [])).toBe(true);
    expect(await canChatContinueJobs("codex")).toBe(false);
    expect(await canChatContinueJobs("codex", ["ide"])).toBe(true);
    expect(await canChatContinueJobs("codex", ["widgets"])).toBe(false);
    await setFeatureAgent("ide", "codex", true);
    expect(await canChatContinueJobs("codex")).toBe(true);
    expect(await canChatContinueJobs("codex", [])).toBe(false);
  });

  it("builds a continuation prompt with the job id, diff instructions, error and worktree note", () => {
    const text = jobContinuationPrompt(jobOf({ worktree: { id: "w1", branch: "b1" } }));
    expect(text).toContain("aaaaaaaaaaaa");
    expect(text).toContain("«Починить guard»");
    expect(text).toContain("ide.agent.job.diff");
    expect(text).toContain("изолированной копии");
    const failed = jobContinuationPrompt(jobOf({ status: "error", error: "boom" }));
    expect(failed).toContain("Ошибка: boom");
    expect(failed).not.toContain("изолированной копии");
  });

  it("wakes an originating chat on the server once per messageId and respects the ide feature", async () => {
    const calls = [];
    const registerFake = (id, builtin) =>
      registerAgentBackend({
        id,
        label: id,
        builtin,
        available: () => true,
        async run(options) {
          calls.push({
            backend: id,
            chat: options.chat,
            origin: getRequestOrigin(),
            message: options.message,
            hasCommands: typeof options.commands === "function",
          });
          options.emit("text", { text: `Проверено (${id})` });
          options.emit("done", { text: `Проверено (${id})` });
        },
      });

    registerFake("fake-builtin", true);
    registerFake("fake-external", false);
    registerBuiltinAgentFeatures();
    try {
      await writeAgentHistory(
        "chat-builtin",
        [{ id: "u0", role: "user", text: "запусти", at: 1, tools: [] }],
        { project: "p1", backend: "fake-builtin" },
      );
      await writeAgentHistory(
        "chat-ext-off",
        [{ id: "u0", role: "user", text: "запусти", at: 1, tools: [] }],
        { project: "p1", backend: "fake-external" },
        [],
      );
      await writeAgentHistory(
        "chat-ext-on",
        [{ id: "u0", role: "user", text: "запусти", at: 1, tools: [] }],
        { project: "p1", backend: "fake-external" },
        ["ide"],
      );

      const builtinJob = jobOf({ id: "111111111111", origin: "chat-builtin", messageId: "m1" });
      await saveJob(builtinJob);
      expect(await continueJobChat(publicJob(builtinJob))).toBe(true);
      await waitUntil(async () => {
        const turns = await readAgentHistory("chat-builtin");
        return turns.some((turn) => turn.role === "assistant" && turn.text.includes("Проверено"));
      });
      const builtinTurns = await readAgentHistory("chat-builtin");
      expect(builtinTurns.some((turn) => turn.auto === "111111111111")).toBe(true);
      expect(calls[0]).toMatchObject({
        backend: "fake-builtin",
        chat: "chat-builtin",
        hasCommands: true,
        origin: "unknown",
      });

      // Duplicate completion for the same messageId is ignored.
      expect(await continueJobChat(builtinJob)).toBe(false);

      // External chat without IDE MCP is not woken.
      const extOffJob = jobOf({ id: "222222222222", origin: "chat-ext-off", messageId: "m1" });
      await saveJob(extOffJob);
      expect(await continueJobChat(extOffJob)).toBe(false);

      // External chat with IDE MCP enabled is woken on the server.
      const extOnJob = jobOf({ id: "333333333333", origin: "chat-ext-on", messageId: "m1" });
      await saveJob(extOnJob);
      expect(await continueJobChat(extOnJob)).toBe(true);
      await waitUntil(async () => {
        const turns = await readAgentHistory("chat-ext-on");
        return turns.some((turn) => turn.role === "assistant" && turn.text.includes("Проверено"));
      });
      expect(calls.filter((call) => call.chat === "chat-ext-on")).toHaveLength(1);
    } finally {
      unregisterAgentBackend("fake-external");
      registerBuiltinAgentFeatures();
    }
  });
});

async function mcp(runId, request) {
  const req = {
    socket: { remoteAddress: "127.0.0.1" },
    headers: { host: "localhost:4177", authorization: "Bearer " + (await ensureIdeMcpToken()) },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ projectId: "p1", runId, request }));
    },
  };
  let result;
  const res = {
    setHeader() {},
    end(body) {
      result = JSON.parse(body).output;
    },
  };
  await routes.find((route) => route.path === "/api/ide/command-request").handler({ req, res });
  return result;
}

it("restores the queued completion once in the parent worktree and serves MCP without a page", async () => {
  await git(workdir, ["init"]);
  await writeFile(join(workdir, "before.txt"), "initial");
  await git(workdir, ["add", "."]);
  await git(workdir, [
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-m",
    "initial",
  ]);
  const copy = await createWorktree("p1", workdir);
  await writeFile(join(workdir, "before.txt"), "prior edits");
  await writeFile(join(workdir, "after.txt"), "job output");
  const job = jobOf({ requestOrigin: "hub", dirty: ["before.txt"] });
  const calls = [];
  const backend = "test-continuation";
  registerAgentBackend({
    id: backend,
    label: backend,
    async run(options) {
      const call = { cwd: options.cwd, origin: getRequestOrigin() };
      calls.push(call);
      const command = "ide.agent.job.diff";
      const invoke = (request) => mcp(options.run.id, request);
      const list = await invoke({ operation: "list", query: command });
      const scope = list.commands[0].scope;
      call.description = await invoke({ operation: "describe", command, scope });
      call.output = await invoke({ operation: "execute", command, scope, args: { job: job.id } });
      const res = { setHeader() {}, end() {} };
      await handleAgentRun({ res, body: { chat: job.origin, message: "concurrent" } });
      call.status = res.statusCode;
      options.emit("done", { text: "verified" });
    },
  });
  try {
    await writeAgentHistory(
      job.origin,
      [{ id: "a", role: "assistant", text: "started", tools: [], worktree: copy }],
      { project: "p1", backend },
      ["ide"],
    );
    await saveJob(job);
    enqueueContinuation(job);
    closeHistoryStore();
    startJobContinuation();
    await waitUntil(async () => (await readAgentHistory(job.origin)).at(-1)?.text === "verified");
    expect(calls).toMatchObject([
      {
        cwd: copy.cwd,
        origin: "hub",
        description: { id: "ide.agent.job.diff" },
        output: { diff: { files: ["after.txt"], patch: expect.stringContaining("job output") } },
        status: 409,
      },
    ]);
    expect(pendingKeys()).toEqual([]);
    stopJobContinuation();
    startJobContinuation();
    expect(await continueJobChat(publicJob(job))).toBe(false);
    expect(calls).toHaveLength(1);
  } finally {
    unregisterAgentBackend(backend);
  }
});

it("waits for an ordinary non-hosted run and keeps separate follow-up receipts", async () => {
  const backend = "test-busy";
  const job = jobOf({ requestOrigin: "lan" });
  const started = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  const calls = [];
  registerAgentBackend({
    id: backend,
    label: backend,
    async run(options) {
      if (options.message === "ordinary") {
        started.resolve();
        await unblock.promise;
      } else calls.push(getRequestOrigin());
      options.emit("done", { text: "finished" });
    },
  });
  try {
    await writeAgentHistory(
      job.origin,
      [{ id: "u", role: "user", text: "start", tools: [] }],
      { project: "p1", backend },
      ["ide"],
    );
    const run = handleAgentRun({
      res: { writeHead() {}, on() {}, write() {}, end() {} },
      body: { backend, chat: job.origin, projectId: "p1", message: "ordinary" },
    });
    await started.promise;
    for (const item of [job, { ...job, messageId: "follow-up", requestOrigin: "hub" }]) {
      await saveJob(item);
      expect(await continueJobChat(publicJob(item))).toBe(true);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toEqual([]);
    expect(pendingKeys()).toHaveLength(2);
    unblock.resolve();
    await run;
    await waitUntil(
      async () =>
        (await readAgentHistory(job.origin)).filter((t) => t.text === "finished").length === 2,
    );
    expect(calls).toEqual(["lan", "hub"]);
    expect(pendingKeys()).toEqual([]);
  } finally {
    unblock.resolve();
    unregisterAgentBackend(backend);
  }
});

it("queues a real job before the subscriber starts and uses the follow-up caller's origin", async () => {
  const backend = "test-finish";
  const origins = [];
  const chat = "chat-finish";
  registerAgentBackend({
    id: backend,
    label: backend,
    async run(options) {
      if (options.chat === chat) origins.push(getRequestOrigin());
      options.emit("done", { text: "verified" });
    },
  });
  try {
    await writeAgentHistory(
      chat,
      [{ id: "u", role: "user", text: "start", tools: [] }],
      { project: "p1", backend },
      ["ide"],
    );
    const job = await withRequestOrigin("lan", () =>
      startJob({ projectId: "p1", backend, cwd: workdir, origin: chat, task: "test" }),
    );
    await waitUntil(() => pendingKeys().length === 1);
    startJobContinuation();
    const replies = async () =>
      (await readAgentHistory(chat)).filter((turn) => turn.text === "verified").length;
    await waitUntil(async () => (await replies()) === 1);
    await withRequestOrigin("hub", () => followUpJob(job.id, "more"));
    await waitUntil(async () => (await replies()) === 2);
    expect(origins).toEqual(["lan", "hub"]);
    expect(pendingKeys()).toEqual([]);
  } finally {
    unregisterAgentBackend(backend);
  }
});

async function prepareParent(backend, run) {
  registerAgentBackend({ id: backend, label: backend, run });
  const job = jobOf({ origin: backend });
  await writeAgentHistory(
    job.origin,
    [{ id: "u", role: "user", text: "start", tools: [] }],
    { project: "p1", backend },
    ["ide"],
  );
  await saveJob(job);
  return job;
}

it("attaches an open page to a non-hosted continuation without invoking the agent again", async () => {
  const backend = "plugin-attach";
  const release = Promise.withResolvers();
  let calls = 0;
  const job = await prepareParent(backend, async (options) => {
    calls++;
    options.emit("text", { text: "live" });
    if (calls === 1) await release.promise;
    options.emit("done", { text: "complete" });
  });
  try {
    await continueJobChat(job);
    await waitUntil(() => calls === 1);
    const attach = (await readAgentHistory(job.origin)).at(-1).run;
    const received = Promise.withResolvers();
    const next = Promise.withResolvers();
    let conflict;
    let committed;

    const res = {
      writeHead() {},
      on() {},
      end() {
        void handleAgentRun({
          body: { backend, chat: job.origin, projectId: "p1", message: "next" },
          res: {
            on() {},
            writeHead() {},
            setHeader() {},
            write() {},
            end(response) {
              conflict = response;
            },
          },
        }).then(next.resolve, next.reject);
      },
      write(chunk) {
        if (chunk.includes("history-committed")) committed = JSON.parse(chunk.split("data: ")[1]);
        if (chunk.includes("live")) received.resolve();
      },
    };
    const viewer = handleAgentRun({ body: { attach }, res });
    await received.promise;
    release.resolve();
    await viewer;
    await next.promise;
    expect(conflict).toBeUndefined();
    expect(committed.revision).toBe((await historyRequest(job.origin)).data.continuationRevision);
    await waitUntil(async () => (await readAgentHistory(job.origin)).at(-1).text === "complete");
    expect(calls).toBe(2);
  } finally {
    release.resolve();
    unregisterAgentBackend(backend);
  }
});

async function historyRequest(id, body) {
  const method = body ? "PUT" : "GET";
  const req = {
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(body));
    },
  };
  const res = {
    setHeader() {},
    end(raw) {
      this.data = JSON.parse(raw);
    },
  };
  await agentRoutes
    .find((r) => r.path === "/api/agent/history/:id" && r.method === method)
    .handler({ req, res, params: { id } });
  return res;
}

it("rejects a delayed page autosave after the server committed the answer", async () => {
  const backend = "late-save";
  const job = await prepareParent(backend, async (options) =>
    options.emit("done", { text: "complete" }),
  );
  try {
    const old = (await historyRequest(job.origin)).data;
    await continueJobChat(job);
    await waitUntil(async () => (await readAgentHistory(job.origin)).at(-1).text === "complete");
    const response = await historyRequest(job.origin, old);
    expect((await readAgentHistory(job.origin)).at(-1).text).toBe("complete");
    expect(response.statusCode).toBe(409);
    const fresh = (await historyRequest(job.origin)).data;
    expect((await historyRequest(job.origin, fresh)).statusCode).toBe(200);
  } finally {
    unregisterAgentBackend(backend);
  }
});

it("reads the corresponding result after two real job turns finish before recovery", async () => {
  const backend = "queued-followup";
  const results = [];
  let staleDiff;
  let job;
  await prepareParent(backend, async (options) => {
    if (options.chat === backend) {
      const read = (command) =>
        options.commands({
          operation: "execute",
          command,
          scope: "editor:p1",
          args: { job: job.id },
        });
      const result = await read("ide.agent.job.result");
      const log = await read("ide.agent.job.log");
      if (!results.length)
        staleDiff = await read("ide.agent.job.diff").catch((error) => error.message);
      results.push([result.result, log.toolCalls.at(-1)?.data.name]);
    } else options.emit("tool", { id: options.message, name: options.message });
    options.emit("done", { text: options.chat === backend ? "verified" : options.message });
  });
  try {
    job = await startJob({
      projectId: "p1",
      backend,
      cwd: workdir,
      origin: backend,
      task: "first",
    });
    await waitUntil(() => pendingKeys().length === 1);
    await followUpJob(job.id, "second");
    await waitUntil(() => pendingKeys().length === 2);
    startJobContinuation();
    await waitUntil(
      async () =>
        (await readAgentHistory(backend)).filter((t) => t.text === "verified").length === 2,
    );
    expect(results).toEqual([
      ["first", "first"],
      ["second", "second"],
    ]);
    expect(staleDiff).toContain("Diff предыдущего хода недоступен");
  } finally {
    unregisterAgentBackend(backend);
  }
});

it("lists page commands alongside server job commands for an empty query", async () => {
  const page = attachEventStream("viewer", true, (event, data) => {
    if (event === "ide-command-request" && claimIdeCommand(data.id, "viewer"))
      completeIdeCommand(data.id, "viewer", {
        output: {
          commands: [{ id: "ide.workbench.tabs", scope: "workbench" }],
          scopes: [{ id: "workbench" }],
        },
      });
  });
  try {
    const list = await buildContinuationCommands("p1")({ operation: "list", query: "" });
    expect(list.commands.map((c) => c.id)).toEqual(
      expect.arrayContaining(["ide.workbench.tabs", "ide.agent.job.result"]),
    );
  } finally {
    page.close();
  }
});

it("commits the ordinary answer before a waiting continuation, even without the page's final PUT", async () => {
  const backend = "ordinary-final";
  const started = Promise.withResolvers(),
    finish = Promise.withResolvers();
  let parent;
  const job = await prepareParent(backend, async (options) => {
    if (options.message === "ordinary") {
      started.resolve();
      await finish.promise;
      options.emit("text", { text: "partial" });
      options.emit("session", { backend, id: "session-1" });
      options.emit("done", { text: "ordinary complete" });
    } else {
      parent = (await readAgentHistory(options.chat)).find((t) => t.id === "answer");
      options.emit("done", { text: "followed" });
    }
  });
  try {
    const old = (await historyRequest(job.origin)).data;
    old.turns.push({ id: "answer", role: "assistant", tools: [], text: "" });
    expect((await historyRequest(job.origin, old)).statusCode).toBe(200);
    const events = [];
    const run = handleAgentRun({
      res: {
        writeHead() {},
        on() {},
        write(chunk) {
          events.push(chunk);
        },
        end() {},
      },
      body: {
        chat: job.origin,
        projectId: "p1",
        backend,
        message: "ordinary",
        assistantId: "answer",
      },
    });
    await started.promise;
    expect(await continueJobChat(job)).toBe(true);
    finish.resolve();
    await run;
    expect(events.join("")).toContain("history-committed");
    expect((await historyRequest(job.origin, old)).statusCode).toBe(409);
    await waitUntil(async () => (await readAgentHistory(job.origin)).at(-1).text === "followed");
    expect(parent).toMatchObject({
      text: "ordinary complete",
      parts: [{ type: "text", text: "ordinary complete" }],
      session: { backend, id: "session-1" },
    });
  } finally {
    finish.resolve();
    unregisterAgentBackend(backend);
  }
});

it("keeps ordered work, repeated tool updates, task progress and Judge decisions without a page", async () => {
  const backend = "offline-answer";
  const job = await prepareParent(backend, async ({ emit }) => {
    emit("thought", { text: "one" });
    emit("thought", { text: " two" });
    emit("task", { id: "t", title: "check", summary: "started" });
    emit("tool", { id: "call", name: "read", input: "a" });
    emit("tool", { id: "call", name: "read", input: "b" });
    emit("tool-result", { id: "call", output: "ok" });
    const verdict = {
      tool: "read",
      decision: "auto",
      at: 23,
      verdict: { score: 1, label: "ok", reason: "read", confidence: "high" },
    };
    emit("judge", verdict);
    emit("judge", verdict);
    emit("task", { id: "t", status: "done", summary: "finished" });
    emit("text", { text: "answer" });
    emit("done", { text: "answer" });
  });
  try {
    await continueJobChat(job);
    await waitUntil(async () => (await readAgentHistory(job.origin)).at(-1).text === "answer");
    const answer = (await readAgentHistory(job.origin)).at(-1);
    expect(answer.parts.map((part) => part.type)).toEqual(["thought", "tool", "judge", "text"]);
    expect(answer.parts[0].text).toBe("one two");
    expect(answer.tools).toMatchObject([{ id: "call", input: "b", detail: "ok", status: "done" }]);
    expect(answer.tasks).toMatchObject([{ id: "t", status: "done", log: ["started", "finished"] }]);
  } finally {
    unregisterAgentBackend(backend);
  }
});

it("stopping a hosted run does not bump continuationRevision, so editing and resending succeeds", async () => {
  const backend = "stop-and-edit";
  const chat = "stop-edit-chat";
  const started = Promise.withResolvers();
  registerAgentBackend({
    id: backend,
    title: backend,
    capabilities: { hosted: true },
    async run(options) {
      options.emit("text", { text: "partial" });
      started.resolve();
      await new Promise((resolve) => {
        if (options.abort?.aborted) resolve();
        else options.abort?.addEventListener("abort", resolve, { once: true });
      });
    },
  });
  try {
    const initial = {
      continuationRevision: 0,
      turns: [
        { id: "u1", role: "user", text: "original", tools: [] },
        { id: "a1", role: "assistant", text: "", tools: [] },
      ],
    };
    expect((await historyRequest(chat, initial)).statusCode).toBe(200);
    let runId = "";
    let onClose;
    const events = [];
    const run = handleAgentRun({
      res: {
        writeHead(_status, headers) {
          runId = headers?.["X-Agent-Run"] ?? "";
        },
        on(event, fn) {
          if (event === "close") onClose = fn;
        },
        write(chunk) {
          events.push(chunk);
        },
        end() {},
      },
      body: {
        chat,
        projectId: "p1",
        backend,
        message: "original",
        assistantId: "a1",
      },
    });
    await started.promise;
    // Simulate client stop(): cancel the server run and immediately detach the stream.
    await cancelRun(runId);
    onClose?.();
    await run;

    expect(events.join("")).not.toContain("history-committed");
    const afterStop = (await historyRequest(chat)).data;
    expect(afterStop.continuationRevision).toBe(0);
    expect(afterStop.turns.find((turn) => turn.id === "a1")?.text).toBe("partial");
    expect(afterStop.turns.find((turn) => turn.id === "a1")?.run).toBeUndefined();
    // Editing the message and saving with the page's unchanged continuationRevision must succeed.
    const edited = {
      continuationRevision: 0,
      turns: [
        { id: "u2", role: "user", text: "edited", tools: [] },
        { id: "a2", role: "assistant", text: "", tools: [] },
      ],
    };
    expect((await historyRequest(chat, edited)).statusCode).toBe(200);
  } finally {
    unregisterAgentBackend(backend);
  }
});

it("emits chat-changed when a hosted page answer commits after all viewers detached", async () => {
  const backend = "detached-commit";
  const chat = "detached-commit-chat";
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  registerAgentBackend({
    id: backend,
    title: backend,
    capabilities: { hosted: true },
    async run(options) {
      started.resolve();
      await finish.promise;
      options.emit("done", { text: "finished offline" });
    },
  });
  const changed = [];
  const page = attachEventStream("viewer-detached", true, (event, data) => {
    if (event === "chat-changed") changed.push(data.chat);
  });
  try {
    expect(
      (
        await historyRequest(chat, {
          continuationRevision: 0,
          turns: [
            { id: "u1", role: "user", text: "hello", tools: [] },
            { id: "a1", role: "assistant", text: "", tools: [] },
          ],
        })
      ).statusCode,
    ).toBe(200);
    let onClose;
    const run = handleAgentRun({
      res: {
        writeHead() {},
        on(event, fn) {
          if (event === "close") onClose = fn;
        },
        write() {},
        end() {},
      },
      body: {
        chat,
        projectId: "p1",
        backend,
        message: "hello",
        assistantId: "a1",
      },
    });
    await started.promise;
    // Viewer detaches without cancelling the hosted run.
    onClose?.();
    finish.resolve();
    await run;

    expect((await historyRequest(chat)).data.continuationRevision).toBeGreaterThan(0);
    expect(changed).toContain(chat);
  } finally {
    finish.resolve();
    page.close();
    unregisterAgentBackend(backend);
  }
});

it("delivers history-committed without chat-changed while a viewer is still attached", async () => {
  const backend = "attached-commit";
  const chat = "attached-commit-chat";
  registerAgentBackend({
    id: backend,
    title: backend,
    capabilities: { hosted: true },
    async run(options) {
      options.emit("done", { text: "finished online" });
    },
  });
  const changed = [];
  const page = attachEventStream("viewer-attached", true, (event, data) => {
    if (event === "chat-changed") changed.push(data.chat);
  });
  try {
    expect(
      (
        await historyRequest(chat, {
          continuationRevision: 0,
          turns: [
            { id: "u1", role: "user", text: "hello", tools: [] },
            { id: "a1", role: "assistant", text: "", tools: [] },
          ],
        })
      ).statusCode,
    ).toBe(200);
    const events = [];
    await handleAgentRun({
      res: {
        writeHead() {},
        on() {},
        write(chunk) {
          events.push(chunk);
        },
        end() {},
      },
      body: {
        chat,
        projectId: "p1",
        backend,
        message: "hello",
        assistantId: "a1",
      },
    });

    expect(events.join("")).toContain("history-committed");
    expect((await historyRequest(chat)).data.continuationRevision).toBeGreaterThan(0);
    expect(changed).not.toContain(chat);
  } finally {
    page.close();
    unregisterAgentBackend(backend);
  }
});
