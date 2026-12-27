import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let directory;
let folder;
let previous;
let jobs;
let runs;
let store;
let attached;
let replayed;

// Git worktrees and fs on Windows CI runners are an order of magnitude slower than on Linux/macOS.
async function until(check, timeoutMs = process.platform === "win32" ? 90_000 : 15_000, where) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  // The dump of the state that never arrived tells a hang apart from plain slowness.
  let detail = "";
  if (where) detail = String((await where().catch(() => "")) ?? "");
  throw new Error(`condition not met in time${detail ? `: ${detail}` : ""}`);
}

// A scripted backend: the task text picks what it does. No real CLI is started.
const fake = {
  id: "fake-job",
  label: "Fake Job",
  capabilities: { hosted: true },
  async run(options) {
    attached.push({
      attach: options.run?.attach,
      approvals: !!options.approve,
      bridge: !!options.commands,
    });
    const { emit } = options;
    emit("session", { id: "sess-1", backend: "fake-job" });
    const task = options.message;
    if (task === "stream" || task === "replace") {
      emit("text", { text: "Проверяю" });
      emit("thought", { text: "Ход работы" });
      emit("text", { text: "FI" });
      emit("usage", { input: 3, output: 1 });
      emit("text", { text: "X: ошибка" });
      if (task === "replace") emit("done", { text: "Итог от агента" });
      return;
    }
    if (task === "hang") {
      emit("text", { text: "working" });
      if (!options.abort.aborted)
        await new Promise((resolve) =>
          options.abort.addEventListener("abort", resolve, { once: true }),
        );
      return;
    }
    if (task === "fail") {
      emit("error", { error: "boom" });
      return;
    }
    if (task === "multi") {
      const answers = await options.ask({
        questions: [
          {
            id: "q1",
            question: "Which?",
            options: [
              { id: "a", label: "A" },
              { id: "b", label: "B" },
            ],
            multiple: true,
          },
          {
            id: "q2",
            question: "Why?",
            options: [{ id: "c", label: "C" }],
            multiple: false,
            custom: true,
          },
        ],
      });
      emit("done", { text: `answers=${JSON.stringify(answers)}` });
      return;
    }
    if (task === "ask") {
      const allowed = await options.approve({
        tool: "bash",
        input: { command: "ls" },
        title: "Run ls",
      });
      const answers = await options.ask({
        questions: [
          { id: "q1", question: "Which?", options: [{ id: "a", label: "A" }], multiple: false },
        ],
        custom: true,
      });
      emit("text", { text: `allowed=${allowed} answers=${JSON.stringify(answers)}` });
      emit("done", { text: `allowed=${allowed} answers=${JSON.stringify(answers)}` });
      return;
    }
    if (task === "judge") {
      emit("judge", {
        tool: "Read",
        title: "Read a.txt",
        verdict: { score: 1, label: "безопасно", reason: "Только чтение", confidence: "high" },
        decision: "auto",
        at: 123,
      });
      const allowed = await options.approve({
        tool: "bash",
        input: { command: "rm -rf build" },
        title: "rm -rf build",
        judge: {
          score: 4,
          label: "высокий",
          reason: "Удаление файлов",
          confidence: "high",
          effect: "Удалит build",
        },
      });
      emit("done", { text: `judged=${allowed}` });
      return;
    }
    emit("text", { text: "hel" });
    emit("text", { text: "lo" });
    emit("tool", {
      id: "t1",
      name: "Write",
      input: { file_path: join(options.cwd, "made.txt"), content: "x" },
    });
    emit("tool-result", { id: "t1", name: "Write", output: "ok" });
    await writeFile(join(options.cwd, "made.txt"), "x");
    emit("done", { text: "final answer" });
  },
};

const replay = {
  id: "fake-replay",
  label: "Fake Replay",
  capabilities: { hosted: true },
  async run(options) {
    replayed.push({ message: options.message, history: options.history });
    options.emit("done", { text: `answer to ${options.message}` });
  },
};

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "projector-jobs-")));
  previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = join(directory, "data");
  folder = join(directory, "project");
  await mkdir(folder, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: folder });
  execFileSync("git", ["config", "user.email", "t@t"], { cwd: folder });
  execFileSync("git", ["config", "user.name", "t"], { cwd: folder });
  await writeFile(join(folder, "a.txt"), "one\n");
  execFileSync("git", ["add", "-A"], { cwd: folder });
  execFileSync("git", ["commit", "-qm", "init"], { cwd: folder });
  const agent = await import("../modules/agent/index.ts");
  agent.registerAgentBackend(fake);
  agent.registerAgentBackend(replay);
  jobs = agent;
  runs = agent;
  store = await import("../modules/agent/jobs-store.ts");
  attached = [];
  replayed = [];
});
afterAll(async () => {
  process.env.XDG_DATA_HOME = previous;
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const start = (task, extra = {}) =>
  jobs.startJob({ backend: "fake-job", task, projectId: "p1", cwd: folder, ...extra });
const settled = (id) =>
  until(async () => {
    const found = await jobs.readJob(id);
    return found && jobs.isFinished(found.job.status) ? found : undefined;
  });

describe("background agent jobs", () => {
  it.each([
    ["stream", "FIX: ошибка"],
    ["replace", "Итог от агента"],
  ])("keeps progress in the journal and returns only the answer (%s)", async (task, result) => {
    const { job, journal } = await settled((await start(task)).id);
    expect(job.result).toBe(result);
    expect(
      journal
        .filter((item) => item.event === "text")
        .map((item) => item.data.text)
        .join(""),
    ).toBe("ПроверяюFIX: ошибка");
  });

  it("runs a task without a client and keeps the journal, answer and changed files", async () => {
    const job = await start("quick");
    expect(job.status).toBe("queued");
    const { job: done, journal } = await settled(job.id);
    expect(done.status).toBe("done");
    expect(done.result).toBe("final answer");
    expect(done.sessionId).toBe("sess-1");
    expect(done.files).toContain("made.txt");
    expect(done.pending).toEqual([]);
    // Text deltas are one entry; the journal keeps the chat event names.
    expect(journal.filter((entry) => entry.event === "text")).toHaveLength(1);
    expect(journal.find((entry) => entry.event === "text").data.text).toBe("hello");
    expect(journal.map((entry) => entry.event)).toEqual(
      expect.arrayContaining(["tool", "tool-result", "status"]),
    );
    // The command bridge of Projector is never offered; the run record is collected.
    expect(attached.at(-1)).toMatchObject({ attach: false, approvals: true, bridge: false });
    expect(await runs.readRun(done.runId)).toBeNull();
    // It is on disk, so it outlives the server. The final record is written after its status
    // becomes visible, so wait for the file instead of racing the write.
    const saved = await until(
      async () => {
        const found = await store.loadJob(job.id);
        return found?.status === "done" ? found : undefined;
      },
      undefined,
      async () => JSON.stringify((await jobs.readJob(job.id)).job),
    );
    expect(saved.result).toBe("final answer");
    expect((await jobs.listJobs("p1")).map((item) => item.id)).toContain(job.id);
    expect(await jobs.listJobs("other")).toEqual([]);
  });

  it("replays every earlier follow-up when the agent has no native session", async () => {
    const job = await start("original", { backend: "fake-replay" });
    expect(job.history).toBeUndefined();
    await settled(job.id);
    await jobs.followUpJob(job.id, "second");
    await settled(job.id);
    await jobs.followUpJob(job.id, "third");
    await settled(job.id);
    expect(replayed.map((call) => call.message)).toEqual(["original", "second", "third"]);
    expect(replayed[2].history).toEqual([
      { role: "user", content: "original" },
      { role: "assistant", content: "answer to original" },
      { role: "user", content: "second" },
      { role: "assistant", content: "answer to second" },
    ]);
    const saved = await until(async () => {
      const found = await store.loadJob(job.id);
      return found?.history?.length === 6 ? found : undefined;
    });
    expect(saved.history).toHaveLength(6);
    expect((await jobs.readJob(job.id)).job.history).toBeUndefined();
    expect((await jobs.listJobs("p1")).find((item) => item.id === job.id).history).toBeUndefined();
  });

  it("turns a permission and a question into needs-user and goes on after the answers", async () => {
    const job = await start("ask");
    const waiting = async (kind) =>
      until(async () => {
        const { job: now } = await jobs.readJob(job.id);
        return now.status === "needs-user" && now.pending[0]?.kind === kind ? now : undefined;
      });
    const permission = await waiting("permission");
    expect(permission.pending[0]).toMatchObject({ title: "Run ls" });
    await expect(jobs.answerJob(job.id, { text: "да" })).rejects.toThrow(/карточкой/);
    await expect(jobs.answerJob(job.id, { answers: null })).rejects.toThrow(/карточкой/);
    const after = await jobs.answerJob(job.id, { allow: true });
    expect(after.pending).toEqual([]);
    const question = await waiting("question");
    expect(question.pending[0].questions[0].id).toBe("q1");
    await jobs.answerJob(job.id, { request: question.pending[0].id, text: "A" });
    const { job: done, journal } = await settled(job.id);
    expect(done.result).toBe('allowed=true answers={"q1":["A"]}');
    expect(journal.filter((entry) => entry.event === "answer")).toHaveLength(2);
    await expect(jobs.answerJob(job.id, { text: "да" })).rejects.toThrow();
  });

  it("answers several questions by option ids", async () => {
    const job = await start("multi");
    const waiting = await until(async () => {
      const { job: now } = await jobs.readJob(job.id);
      return now.status === "needs-user" ? now : undefined;
    });
    expect(waiting.pending[0].questions.map((item) => item.id)).toEqual(["q1", "q2"]);
    await jobs.answerJob(job.id, { answers: { q1: ["a", "b"], q2: ["c"] } });
    const { job: done, journal } = await settled(job.id);
    expect(done.result).toBe('answers={"q1":["a","b"],"q2":["c"]}');
    expect(journal.filter((entry) => entry.event === "answer")).toHaveLength(1);
  });

  it("refuses a permission when the answer is no, and skips it when unattended it allows", async () => {
    const job = await start("ask");
    await until(async () => (await jobs.readJob(job.id)).job.pending.length === 1);
    await jobs.answerJob(job.id, { allow: false });
    await until(async () => (await jobs.readJob(job.id)).job.pending[0]?.kind === "question");
    await jobs.answerJob(job.id, { answers: null });
    expect((await settled(job.id)).job.result).toBe("allowed=false answers=null");

    const free = await start("ask", { unattended: true });
    expect((await settled(free.id)).job.result).toBe("allowed=true answers=null");
  });

  it("stops a working job, preserves its output and wakes a long poll", async () => {
    const job = await start("hang");
    // The job enters running before the backend emits its first chunk.
    const running = await until(async () => {
      const { job: current, journal } = await jobs.readJob(job.id);
      return journal.some(({ event, data }) => event === "text" && data.text === "working")
        ? current
        : undefined;
    });
    expect(running.status).toBe("running");
    const waiting = jobs.waitForJob(job.id, running.rev, 30);
    await jobs.stopJob(job.id);
    const { job: done } = await waiting;
    expect(done.rev).toBeGreaterThan(running.rev);
    expect(done.status).toBe("stopped");
    expect(done.result).toBe("working");
    // A finished job answers even if the caller's revision is ahead.
    const started = Date.now();
    await jobs.waitForJob(job.id, 999, 30);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("reports an agent failure", async () => {
    const job = await start("fail");
    const { job: done } = await settled(job.id);
    expect(done.status).toBe("error");
    expect(done.error).toBe("boom");
  });

  it("takes over unfinished jobs after a restart, once, rejoining their run", async () => {
    const runId = await runs.createRun({
      backend: "fake-job",
      message: "quick",
      history: [],
      cwd: folder,
      chat: "job:aaaaaaaaaaaa",
    });
    await store.saveJob({
      id: "aaaaaaaaaaaa",
      backend: "fake-job",
      task: "quick",
      projectId: "p1",
      cwd: folder,
      unattended: false,
      status: "needs-user",
      rev: 5,
      createdAt: Date.now(),
      runId,
      result: "",
      files: [],
      pending: [{ id: "stale", kind: "permission", title: "old" }],
    });
    // A run of a job is not listed as a second run.
    expect(await runs.listLiveRuns()).toEqual([]);
    await Promise.all([jobs.recoverJobs(), jobs.recoverJobs()]);
    const { job } = await settled("aaaaaaaaaaaa");
    expect(job.status).toBe("done");
    expect(job.pending).toEqual([]);
    expect(attached.filter((item) => item.attach === true)).toHaveLength(1);
  });

  it("marks a restarted job whose run is gone as failed", async () => {
    await store.saveJob({
      id: "bbbbbbbbbbbb",
      backend: "fake-job",
      task: "quick",
      projectId: "p1",
      cwd: folder,
      unattended: false,
      status: "running",
      rev: 2,
      createdAt: Date.now(),
      runId: "cccccccccccc",
      result: "",
      files: [],
      pending: [],
    });
    await jobs.recoverJobs();
    const { job } = await settled("bbbbbbbbbbbb");
    expect(job.status).toBe("error");
    expect(job.error).toMatch(/потерян/);
  });

  it("removes only finished jobs", async () => {
    const job = await start("hang");
    await expect(jobs.removeJob(job.id)).rejects.toThrow(/работает/);
    const running = await until(async () => {
      const found = await jobs.readJob(job.id);
      return found.job.status === "running" ? found.job : undefined;
    });
    // Remove as soon as a long poll sees the final status, while final writes may still be pending.
    const final = jobs.waitForJob(job.id, running.rev, 30);
    await jobs.stopJob(job.id);
    expect((await final).job.status).toBe("stopped");
    await jobs.removeJob(job.id);
    expect(await jobs.readJob(job.id)).toBeNull();
    expect(await jobs.readJob("../etc")).toBeNull();
  });

  it("prunes finished jobs after retention", async () => {
    const { pruneFinishedJobs } = await import("../modules/agent/jobs-retention.ts");
    const endedAt = Date.now() - store.JOB_RETAIN_MS - 1000;
    const old = {
      id: "eeeeeeeeeeee",
      backend: "fake-job",
      task: "old",
      projectId: "p1",
      cwd: folder,
      messageId: "m-old",
      unattended: false,
      status: "done",
      rev: 1,
      createdAt: endedAt,
      endedAt,
      result: "",
      files: [],
      pending: [],
    };
    const now = Date.now();
    const recent = { ...old, id: "dddddddddddd", endedAt: now - store.JOB_RETAIN_MS };
    const running = { ...old, id: "cccccccccccc", status: "running", endedAt: undefined };
    for (const job of [old, recent, running]) await store.saveJob(job);
    expect(await store.loadJob(old.id)).not.toBeNull();
    await pruneFinishedJobs(now);
    for (const job of [recent, running]) {
      expect(await store.loadJob(job.id)).not.toBeNull();
      await store.removeJobFiles(job.id);
    }
    expect(await store.loadJob(old.id)).toBeNull();
  });

  it("preserves judge verdicts on pending permissions and records auto-judge journal notes", async () => {
    const job = await start("judge");
    const waiting = await until(async () => {
      const { job: now } = await jobs.readJob(job.id);
      return now.status === "needs-user" && now.pending.length ? now : undefined;
    });
    expect(waiting.pending[0].judge).toMatchObject({
      score: 4,
      label: "высокий",
      reason: "оценка недоступна",
    });
    const { open } = await import("../modules/agent/jobs.ts");
    const { onEvent, live } = await import("../modules/agent/jobs-live.ts");
    const synthetic = open(
      {
        id: "dddddddddddd",
        backend: "fake-job",
        task: "judge",
        projectId: "p1",
        cwd: folder,
        messageId: "m1",
        unattended: false,
        status: "running",
        rev: 1,
        createdAt: Date.now(),
        result: "",
        files: [],
        pending: [],
      },
      [],
    );
    onEvent(synthetic, "permission-request", {
      id: "perm-judge",
      tool: "bash",
      title: "rm -rf build",
      judge: {
        score: 4,
        label: "высокий",
        reason: "Удаление файлов",
        confidence: "high",
        effect: "Удалит build",
      },
    });
    expect(synthetic.job.pending[0].judge).toMatchObject({
      score: 4,
      label: "высокий",
      reason: "Удаление файлов",
      effect: "Удалит build",
    });
    live.delete("dddddddddddd");
    await jobs.answerJob(job.id, { allow: true });
    const { job: done, journal } = await settled(job.id);
    expect(done.status).toBe("done");
    expect(done.result).toBe("judged=true");
    expect(journal.some((entry) => entry.event === "judge")).toBe(true);
  });

  it("normalizes touched paths inside root regardless of path separator", async () => {
    const { normalizeTouchedPaths, pathsOfCall } = await import("../modules/agent/jobs-files.ts");
    const nested = join(folder, "sub", "file.txt");
    const outside = join(directory, "outside.txt");
    expect(
      normalizeTouchedPaths([join(folder, "a.txt"), nested, outside, "rel.txt", "", null], folder),
    ).toEqual(["a.txt", "sub/file.txt", outside, "rel.txt"]);
    expect(normalizeTouchedPaths([nested], `${folder}/`)).toEqual(["sub/file.txt"]);
    expect(pathsOfCall("edit", { path: nested }, folder)).toEqual(["sub/file.txt"]);
    expect(pathsOfCall("read", { path: nested }, folder)).toEqual([]);
  });
});
