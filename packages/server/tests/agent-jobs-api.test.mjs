import "../../../tests/helpers/builtins.mjs";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vite-plus/test";

const root = await realpath(await mkdtemp(join(tmpdir(), "projector-jobs-api-")));
const work = join(root, "work");
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(join(root, "data", "projector"), { recursive: true });
await mkdir(work, { recursive: true });
const git = (...args) => execFileSync("git", args, { cwd: work });
git("init", "-q", "-b", "main");
git("config", "user.email", "t@t");
git("config", "user.name", "t");
await writeFile(join(work, "a.txt"), "1\n");
git("add", "-A");
git("commit", "-qm", "init");
await writeFile(
  join(root, "data", "projector", "projects.json"),
  JSON.stringify({ projects: [{ id: "p1", name: "work", path: work, commands: [] }] }),
);

const { registerAgentBackend } = await import("../modules/agent/index.ts");
const seen = [];
const observedTool = Promise.withResolvers();
registerAgentBackend({
  id: "fake-api",
  label: "Fake API",
  program: "fake-chat",
  capabilities: { hosted: true },
  async run(options) {
    seen.push({ cwd: options.cwd, selection: options.selection, mode: options.permissionMode });
    options.emit("text", { text: "hi" });
    if (options.message === "routed step") {
      options.emit("status", { phase: "fallback", model: "actual" });
      options.emit("usage", { input: 12, output: 3, cacheRead: 5 });
      options.emit("tool", { name: "edit", id: "call", input: { path: join(work, "a.txt") } });
      await Promise.race([
        observedTool.promise,
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      options.emit("tool-result", { id: "call", output: "ok" });
      options.emit("usage", { input: 4, output: 1, cost: 0.02 });
      options.emit("context", { used: 1234, size: 10000, cost: { amount: 0.1, currency: "USD" } });
    }
    if (options.message === "hang") {
      if (!options.abort.aborted)
        await new Promise((resolve) =>
          options.abort.addEventListener("abort", resolve, { once: true }),
        );
      return;
    }
    if (options.message === "write")
      await writeFile(join(options.cwd, "fork.txt"), "made by the job\n");
    options.emit("done", { text: "ok" });
  },
});
registerAgentBackend({
  id: "fake-missing",
  label: "Fake Missing",
  capabilities: { hosted: true },
  available: () => false,
  run: async () => {},
});
registerAgentBackend({ id: "fake-local", label: "Fake Local", run: async () => {} });

const { handleApi } = await import("../app/api.ts");
const server = createServer((req, res) => void handleApi(req, res));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const request = (path, method = "GET", body, origin = base) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
const until = async (check, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("condition not met in time");
};

test("the agent catalog and chat programs come from the backend registry", async () => {
  const backends = (await (await request("/api/agent/backends")).json()).backends;
  expect(backends.find((item) => item.id === "codex")).toMatchObject({
    label: "Codex",
    program: "codex",
    terminal: { program: "codex", executable: "codex", title: "Codex" },
  });
  expect(backends.find((item) => item.id === "projector").builtin).toBe(true);

  const modes = await (await request("/api/agent/modes")).json();
  expect(modes.programs).toContain("codex");
  expect(modes.programs).toContain("kimi");
  expect(modes.programs).not.toContain("shell");
});

test("the jobs API validates what a client sends and runs a job to its answer", async () => {
  const start = (body, origin) => request("/api/agent/jobs", "POST", body, origin);
  const refused = async (body, pattern) => {
    const response = await start(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(pattern);
  };
  await refused({ projectId: "p1", backend: "projector", task: "x" }, /внешнего агента/);
  await refused({ projectId: "p1", backend: "nope", task: "x" }, /Агент недоступен/);
  await refused({ projectId: "p1", backend: "fake-local", task: "x" }, /в фоне/);
  await refused({ projectId: "p1", backend: "fake-missing", task: "x" }, /не установлена/);
  await refused({ projectId: "p1", backend: "fake-api", task: "  " }, /Опишите/);
  await refused({ projectId: "p1", backend: "fake-api", task: "x".repeat(20_001) }, /длиннее/);
  await refused({ projectId: "nope", backend: "fake-api", task: "x" }, /Проект не найден/);
  // Starting is for the Projector page only: no Origin, no job.
  expect((await start({ projectId: "p1", backend: "fake-api", task: "x" }, "")).status).toBe(403);
  expect(
    (await start({ projectId: "p1", backend: "fake-api", task: "x" }, "http://evil.example"))
      .status,
  ).toBe(403);

  const created = await (
    await start({
      projectId: "p1",
      backend: "fake-api",
      task: "do it",
      mode: "plan",
      origin: "projector:chat",
    })
  ).json();
  expect(created.job).toMatchObject({
    backend: "fake-api",
    projectId: "p1",
    cwd: work,
    origin: "projector:chat",
  });
  const done = await until(async () => {
    const body = await (await request(`/api/agent/jobs/${created.job.id}`)).json();
    return body.job.status === "done" ? body : undefined;
  });
  expect(done.job.result).toBe("ok");
  expect(done.journal.map((entry) => entry.event)).toContain("text");
  // The mode reaches the agent both as a permission mode and as a selection, whatever its kind.
  expect(seen[0].selection).toEqual({ mode: "plan", "permission-mode": "plan" });
  expect(seen[0].mode).toBe("plan");

  const list = await (await request("/api/agent/jobs?projectId=p1")).json();
  expect(list.jobs[0]).toMatchObject({ id: created.job.id, status: "done", resultPreview: "ok" });
  expect(list.jobs[0].result).toBeUndefined();
  expect((await (await request("/api/agent/jobs?projectId=x")).json()).jobs).toEqual([]);

  expect((await request("/api/agent/jobs/aaaaaaaaaaaa")).status).toBe(404);
  expect((await request("/api/agent/jobs/zzz")).status).toBe(404);
  expect((await request(`/api/agent/jobs/${created.job.id}/stop`, "POST", {}, "")).status).toBe(
    403,
  );
  const answer = await request(`/api/agent/jobs/${created.job.id}/answer`, "POST", { text: "да" });
  expect(answer.status).toBe(400);

  expect((await request(`/api/agent/jobs/${created.job.id}`, "DELETE", undefined, "")).status).toBe(
    403,
  );
  expect((await request(`/api/agent/jobs/${created.job.id}`, "DELETE")).status).toBe(200);
  expect((await request(`/api/agent/jobs/${created.job.id}`)).status).toBe(404);
});

test("a job change reaches the page event stream instead of being polled", async () => {
  const { get } = await import("node:http");
  const events = [];
  const stream = await new Promise((resolve) => {
    get(`${base}/api/events?client=jobs-page`, (res) => {
      let buffer = "";
      res.on("data", (chunk) => {
        buffer += chunk;
        const parts = buffer.split("\n\n");
        buffer = parts.pop();
        for (const part of parts) {
          const name = /^event: (.*)$/m.exec(part)?.[1];
          const data = /^data: (.*)$/m.exec(part)?.[1];
          if (name === "jobs-changed" && data) events.push(JSON.parse(data));
        }
      });
      resolve(res);
    });
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const started = await request("/api/agent/jobs", "POST", {
    projectId: "p1",
    backend: "fake-api",
    task: "hi",
  });
  expect(started.status).toBe(201);
  const { job } = await started.json();
  await until(() => events.length);
  expect(events[0]).toMatchObject({ at: expect.any(Number) });
  await until(async () => {
    const body = await (await request(`/api/agent/jobs/${job.id}`)).json();
    return body.job.status === "done";
  });
  expect((await request(`/api/agent/jobs/${job.id}`, "DELETE")).status).toBe(200);
  stream.destroy();
});

test("a job can start from a chat role and keeps its snapshot", async () => {
  const roleResponse = await request("/api/agent/roles", "POST", {
    role: {
      name: "Job reviewer",
      agent: "fake-api",
      selection: { model: "fast" },
      permissionMode: "auto",
    },
  });
  expect(roleResponse.status).toBe(201);
  const role = (await roleResponse.json()).created;
  expect(role).toMatchObject({ kind: "chat", agent: "fake-api" });

  const service = await request("/api/agent/jobs", "POST", {
    projectId: "p1",
    role: "doctor",
    task: "review",
  });
  expect(service.status).toBe(400);
  expect((await service.json()).error).toMatch(/Служебную/);

  const conflict = await request("/api/agent/jobs", "POST", {
    projectId: "p1",
    role: role.id,
    backend: "fake-local",
    task: "review",
  });
  expect(conflict.status).toBe(400);
  expect((await conflict.json()).error).toMatch(/принадлежит/);

  const started = await request("/api/agent/jobs", "POST", {
    projectId: "p1",
    role: role.id,
    task: "review it",
  });
  expect(started.status).toBe(201);
  const job = (await started.json()).job;
  expect(job).toMatchObject({
    backend: "fake-api",
    role: { roleId: role.id, name: "Job reviewer", selection: { model: "fast" } },
  });
  const done = await until(async () => {
    const body = await (await request(`/api/agent/jobs/${job.id}`)).json();
    return body.job.status === "done" ? body : undefined;
  });
  expect(done.job.role).toMatchObject({ roleId: role.id, name: "Job reviewer" });
  expect(seen.at(-1)).toMatchObject({
    selection: { model: "fast", mode: "auto", "permission-mode": "auto" },
    mode: "auto",
  });

  const retried = await request(`/api/agent/jobs/${job.id}/retry`, "POST", {
    task: "review again",
  });
  expect(retried.status).toBe(201);
  const next = (await retried.json()).job;
  expect(next).toMatchObject({
    role: { roleId: role.id, name: "Job reviewer" },
    task: "review again",
  });
  await request(`/api/agent/jobs/${next.id}/stop`, "POST", {});
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${next.id}`)).json()).job.status === "stopped",
  );
  await request(`/api/agent/roles/${role.id}`, "DELETE");
});

test("a job reports an unsupported follow-up and can be retried in place", async () => {
  const start = async (task) =>
    (
      await (
        await request("/api/agent/jobs", "POST", { projectId: "p1", backend: "fake-api", task })
      ).json()
    ).job;
  const job = await start("hang");
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${job.id}`)).json()).job.status === "running",
  );
  const sent = await request(`/api/agent/jobs/${job.id}/send`, "POST", { text: "ещё" });
  expect(sent.status).toBe(200);
  expect((await sent.json()).accepted).toBe(false);
  await request(`/api/agent/jobs/${job.id}/stop`, "POST", {});
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${job.id}`)).json()).job.status === "stopped",
  );
  // A finished job takes a follow-up as a new run in the same record and session.
  const again = await request(`/api/agent/jobs/${job.id}/send`, "POST", { text: "ещё раз" });
  expect(again.status).toBe(200);
  const followUp = await again.json();
  expect(followUp).toMatchObject({ accepted: true, continued: true });
  expect(followUp.job.id).toBe(job.id);
  const followed = await until(async () => {
    const body = await (await request(`/api/agent/jobs/${job.id}`)).json();
    return body.job.status === "done" ? body : undefined;
  });
  expect(followed.job.result).toBe("ok");
  expect(
    followed.journal.filter((entry) => entry.event === "input").map((entry) => entry.data.text),
  ).toContain("ещё раз");
  const retried = await request(`/api/agent/jobs/${job.id}/retry`, "POST", {
    task: "продолжай",
  });
  expect(retried.status).toBe(201);
  const next = (await retried.json()).job;
  expect(next).toMatchObject({ task: "продолжай", projectId: "p1", backend: "fake-api" });
  expect(next.id).not.toBe(job.id);
  await request(`/api/agent/jobs/${next.id}/stop`, "POST", {});
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${next.id}`)).json()).job.status === "stopped",
  );
});

test("a fork starts a second copy from the job's current state", async () => {
  const started = await (
    await request("/api/agent/jobs", "POST", {
      projectId: "p1",
      backend: "fake-api",
      task: "write",
      isolate: true,
    })
  ).json();
  const job = started.job;
  await until(async () => {
    const body = await (await request(`/api/agent/jobs/${job.id}`)).json();
    return body.job.status === "done" ? body : undefined;
  });
  const forked = await (await request(`/api/agent/jobs/${job.id}/fork`, "POST", {})).json();
  const copy = forked.job;
  expect(copy.id).not.toBe(job.id);
  expect(copy.cwd).not.toBe(job.cwd);
  expect(copy.worktree.branch).not.toBe(job.worktree.branch);
  expect(copy.worktree.branch).toMatch(/^projector\//);
  await until(
    async () => (await (await request(`/api/agent/jobs/${copy.id}`)).json()).job.status === "done",
  );
  expect(await readFile(join(copy.cwd, "fork.txt"), "utf8")).toBe("made by the job\n");
  // The original copy stays where it was.
  expect((await (await request(`/api/agent/jobs/${job.id}`)).json()).job.worktree.branch).toBe(
    job.worktree.branch,
  );
});

test("a job in an isolated copy works there and can be stopped", async () => {
  const start = async (task, extra = {}) =>
    request("/api/agent/jobs", "POST", { projectId: "p1", backend: "fake-api", task, ...extra });
  const job = (await (await start("hang", { isolate: true })).json()).job;
  expect(job.worktree.branch).toMatch(/^projector\//);
  expect(job.cwd).not.toBe(work);
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${job.id}`)).json()).job.status === "running",
  );

  // A long poll returns at once when the status moves.
  const poll = request(`/api/agent/jobs/${job.id}?wait=30&rev=${job.rev + 100}`);
  const stopped = await request(`/api/agent/jobs/${job.id}/stop`, "POST", {});
  expect(stopped.status).toBe(200);
  expect((await poll).status).toBe(200);
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${job.id}`)).json()).job.status === "stopped",
  );

  // The copy is visible; a retry takes it over, so the old record loses it and cannot merge it.
  const copy = await (await request(`/api/agent/jobs/${job.id}/worktree`)).json();
  expect(copy.worktree).toMatchObject({ branch: job.worktree.branch });
  const retried = await request(`/api/agent/jobs/${job.id}/retry`, "POST", { task: "hang" });
  expect(retried.status).toBe(201);
  const next = (await retried.json()).job;
  expect(next).toMatchObject({ cwd: job.cwd, worktree: { branch: job.worktree.branch } });
  expect(next.id).not.toBe(job.id);
  const previous = (await (await request(`/api/agent/jobs/${job.id}`)).json()).job;
  expect(previous).toMatchObject({
    worktreeCleared: true,
    worktreeTransferredTo: next.id,
    worktreeClearedBranch: job.worktree.branch,
    cwd: job.cwd,
  });
  expect(previous.worktreeClearedAt).toBeGreaterThan(0);
  expect(previous.worktree).toBeUndefined();
  expect((await request(`/api/agent/jobs/${job.id}/worktree/merge`, "POST", {})).status).toBe(400);
  expect((await request(`/api/agent/jobs/${job.id}/diff`)).status).toBe(409);
  expect((await request(`/api/agent/jobs/${job.id}/send`, "POST", { text: "old" })).status).toBe(
    400,
  );
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${next.id}`)).json()).job.status === "running",
  );
  // This is the state visible during a retry/merge race: the old record still names the copy,
  // but the active retry owns it. Merge must refuse rather than delete the retry's folder.
  const storage = await import("../modules/agent/jobs-store.ts");
  const contended = await storage.loadJob(job.id);
  contended.worktree = job.worktree;
  delete contended.worktreeCleared;
  await storage.saveJob(contended);
  expect((await request(`/api/agent/jobs/${job.id}/worktree/merge`, "POST", {})).status).toBe(409);
  // A Windows checkout of the copy can convert line endings, so compare the text itself.
  expect((await readFile(join(next.cwd, "a.txt"), "utf8")).replace(/\r\n/g, "\n")).toBe("1\n");
  await request(`/api/agent/jobs/${next.id}/stop`, "POST", {});
  await until(
    async () =>
      (await (await request(`/api/agent/jobs/${next.id}`)).json()).job.status === "stopped",
  );
  const nextCopy = await (await request(`/api/agent/jobs/${next.id}/worktree`)).json();
  expect(nextCopy.worktree).toMatchObject({ branch: job.worktree.branch });
  const merged = await (
    await request(`/api/agent/jobs/${next.id}/worktree/merge`, "POST", {})
  ).json();
  expect(merged).toMatchObject({ merged: false, removed: true });
  const mergedJob = (await (await request(`/api/agent/jobs/${next.id}`)).json()).job;
  expect(mergedJob.worktree).toBeUndefined();
  expect(mergedJob.worktreeClearedBranch).toBe(job.worktree.branch);
  expect(mergedJob.worktreeClearedAt).toBeGreaterThan(0);
  expect((await (await request(`/api/agent/jobs/${next.id}/worktree`)).json()).worktree).toBeNull();
  await until(async () =>
    (await (await request("/api/agent/jobs")).json()).jobs.every(
      (item) => item.status !== "running" && item.status !== "queued",
    ),
  );
});

test("a merged copy with ignored files stays attached until explicitly discarded", async () => {
  const { job } = await (
    await request("/api/agent/jobs", "POST", {
      projectId: "p1",
      backend: "fake-api",
      task: "write",
      isolate: true,
    })
  ).json();
  const path = `/api/agent/jobs/${job.id}`;
  const read = async () => (await (await request(path)).json()).job;
  await until(async () => (await read()).status === "done");
  await writeFile(join(job.cwd, ".gitignore"), "private.txt\n");
  await writeFile(join(job.cwd, "private.txt"), "local");
  const merge = await (await request(path + "/worktree/merge", "POST", {})).json();
  expect(merge).toMatchObject({ merged: true, removed: false, job: { worktree: job.worktree } });
  expect(await readFile(join(job.cwd, "private.txt"), "utf8")).toBe("local");
  const retained = await read();
  expect(retained.worktree).toEqual(job.worktree);
  expect(retained.worktreeClearedAt).toBeUndefined();
  const discard = await (await request(path + "/worktree/discard", "POST", {})).json();
  expect(discard).toMatchObject({ discarded: true, removed: true, job: { worktreeCleared: true } });
  expect((await read()).worktree).toBeUndefined();
});

test("job start applies explicit model over selection, role and router and keeps direct custom controls", async () => {
  const routerResponse = await request("/api/agent/routers", "POST", {
    router: {
      name: "Job selector",
      strategy: "ordered",
      candidates: [
        {
          id: "worker",
          backend: "fake-api",
          selection: { model: "router-model", effort: "low" },
        },
      ],
    },
  });
  expect(routerResponse.status).toBe(201);
  const router = (await routerResponse.json()).created;
  const routedRoleResponse = await request("/api/agent/roles", "POST", {
    role: {
      name: "Routed job role",
      agent: "projector",
      routerId: router.id,
      selection: { model: "role-model", provider: "old:model" },
    },
  });
  expect(routedRoleResponse.status).toBe(201);
  const routedRole = (await routedRoleResponse.json()).created;
  const plainRoleResponse = await request("/api/agent/roles", "POST", {
    role: {
      name: "Plain job role",
      agent: "fake-api",
      selection: { model: "role-model", provider: "role:model" },
    },
  });
  expect(plainRoleResponse.status).toBe(201);
  const plainRole = (await plainRoleResponse.json()).created;
  try {
    const routed = await request("/api/agent/jobs", "POST", {
      projectId: "p1",
      role: routedRole.id,
      task: "routed model",
      model: "explicit-model",
      selection: { model: "ignored-model", effort: "high" },
    });
    expect(routed.status).toBe(201);
    const routedJob = (await routed.json()).job;
    expect(routedJob.backend).toBe("fake-api");
    expect(routedJob.selection).toEqual({ model: "explicit-model", effort: "high" });
    expect(routedJob.permissionMode).toBeUndefined();

    const plain = await request("/api/agent/jobs", "POST", {
      projectId: "p1",
      role: plainRole.id,
      task: "role model",
      selection: { effort: "high" },
    });
    expect(plain.status).toBe(201);
    const plainJob = (await plain.json()).job;
    expect(plainJob.backend).toBe("fake-api");
    expect(plainJob.selection).toEqual({
      model: "role-model",
      provider: "role:model",
      effort: "high",
    });
    expect(plainJob.permissionMode).toBeUndefined();

    const direct = await request("/api/agent/jobs", "POST", {
      projectId: "p1",
      backend: "fake-api",
      task: "direct model",
      model: "direct-model",
      selection: { model: "ignored-model", custom_control: "enabled", effort: "medium" },
    });
    expect(direct.status).toBe(201);
    const directJob = (await direct.json()).job;
    expect(directJob.selection).toEqual({
      model: "direct-model",
      custom_control: "enabled",
      effort: "medium",
    });
    expect(directJob.permissionMode).toBeUndefined();

    await until(async () => {
      const found = await (await request(`/api/agent/jobs/${directJob.id}`)).json();
      return found.job.status === "done";
    });
    expect(seen.at(-1)).toMatchObject({
      selection: {
        model: "direct-model",
        custom_control: "enabled",
        effort: "medium",
      },
      mode: undefined,
    });
  } finally {
    await request(`/api/agent/roles/${routedRole.id}`, "DELETE");
    await request(`/api/agent/roles/${plainRole.id}`, "DELETE");
    await request(`/api/agent/routers/${router.id}`, "DELETE");
  }
});

test("role cascades bind the same available model in background jobs and workflow steps", async () => {
  const { executeAgentStep } = await import("../modules/workflows/context-agent.ts");
  const created = await request("/api/agent/routers", "POST", {
    router: {
      name: "Worker",
      strategy: "ordered",
      candidates: [
        { id: "missing", backend: "fake-missing" },
        { id: "worker", backend: "fake-api", selection: { model: "worker" } },
      ],
    },
  });
  expect(created.status).toBe(201);
  const router = (await created.json()).created;
  const role = (
    await (
      await request("/api/agent/roles", "POST", {
        role: {
          name: "Routed",
          agent: "projector",
          routerId: router.id,
          selection: { provider: "old:model" },
        },
      })
    ).json()
  ).created;
  expect(role.routerId).toBe(router.id);
  const response = await request("/api/agent/jobs", "POST", {
    projectId: "p1",
    role: role.id,
    task: "routed job",
  });
  expect(response.status).toBe(201);
  const { job } = await response.json();
  expect(job.backend).toBe("fake-api");
  expect(job.role.selection).toEqual({ model: "worker" });
  await until(
    async () => (await (await request("/api/agent/jobs/" + job.id)).json()).job.status === "done",
  );
  const updates = [];
  const env = {
    runId: "routed",
    projectId: "p1",
    cwd: work,
    signal: new AbortController().signal,
    onStepUpdate(id, patch) {
      updates.push(patch);
      if (patch.agent?.operation === "edit") observedTool.resolve();
    },
  };
  await executeAgentStep(env, "step", { role: role.id, task: "routed step" });
  expect(updates[0]).toMatchObject({
    agent: { role: "Routed", backend: "fake-api" },
    usage: { model: "worker" },
  });
  expect(updates[0].usage.totalTokens).toBeUndefined();
  const live = updates.find((item) => item.agent.operation === "edit");
  expect(live).toMatchObject({
    status: "running",
    agent: { files: ["a.txt"] },
    usage: { model: "actual", totalTokens: 20 },
  });
  expect(live.usage.costUsd).toBeUndefined();
  expect(updates.at(-1)).toMatchObject({
    agent: { files: ["a.txt"], sessionCost: { amount: 0.1, currency: "USD" } },
    usage: { model: "actual", totalTokens: 25, costUsd: 0.02 },
  });
  expect(updates.at(-1).agent.operation).toBeUndefined();
  expect(seen.at(-1).selection).toEqual({ model: "worker" });
  await executeAgentStep(env, "step2", {
    router: router.id,
    task: "direct step",
    model: "override",
  });
  expect(seen.at(-1).selection.model).toBe("override");
});

test("a new chat reuses a restored folder and its saved history prevents cleanup", async () => {
  const { createWorktree } = await import("../modules/agent/index.ts");
  const copy = await createWorktree("p1", work);
  const list = async () =>
    (await (await request("/api/agent/worktrees?projectId=p1")).json()).find(
      (row) => row.id === copy.id,
    );
  const { head } = await list();
  const manage = (action) =>
    request("/api/agent/worktrees", "POST", { projectId: "p1", action, id: copy.id, head });
  expect((await manage("release")).ok).toBe(true);
  expect((await manage("restore")).ok).toBe(true);
  expect((await manage("unpin")).ok).toBe(true);
  expect((await list()).attach).toBe(true);
  const chat = "fake-api:p1:restored";
  const response = await request("/api/agent", "POST", {
    message: "write",
    projectId: "p1",
    backend: "fake-api",
    chat,
    worktree: copy.id,
  });
  const text = await response.text();
  expect(response.ok, text).toBe(true);
  expect(seen.at(-1).cwd).toBe(copy.cwd);
  expect(await readFile(join(copy.cwd, "fork.txt"), "utf8")).toBe("made by the job\n");
  const saved = await request("/api/agent/history/" + encodeURIComponent(chat), "PUT", {
    projectId: "p1",
    backend: "fake-api",
    title: "Restored",
    turns: [
      {
        id: "a",
        role: "assistant",
        at: Date.now(),
        text: "ok",
        tools: [],
        worktree: { id: copy.id, branch: copy.branch },
      },
    ],
  });
  expect(saved.ok).toBe(true);
  expect(await list()).toMatchObject({
    attach: false,
    linked: [{ kind: "chat", id: chat, title: "Restored" }],
  });
  expect((await manage("clean")).ok).toBe(false);
});

test("Canvas uses Judge before requesting an exclusive manual permission", async ({
  onTestFinished,
}) => {
  const verdict = await import("../modules/judge/verdict.ts");
  const assessment = {
    score: 4,
    label: "высокий",
    reason: "Запись",
    confidence: "high",
    conflict: false,
  };
  const judge = vi
    .spyOn(verdict, "judgeAction")
    .mockResolvedValueOnce({ ...assessment, score: 1, label: "безопасно", reason: "Чтение" })
    .mockResolvedValue(assessment);
  onTestFinished(() => judge.mockRestore());
  const { canvasStore } = await import("../modules/canvas/index.ts");
  const { userWorkflowsDir } = await import("../modules/workflows/index.ts");
  registerAgentBackend({
    id: "canvas-approval",
    label: "Approval",
    capabilities: { hosted: true },
    async run(options) {
      const read = await options.approve({ title: "Read?", tool: "read", input: {} });
      if (!read) throw new Error("Read denied");
      const allowed = await options.approve({ title: "Write?", tool: "write", detail: "test" });
      options.emit("done", { text: String(allowed) });
    },
  });
  await mkdir(userWorkflowsDir(), { recursive: true });
  await writeFile(
    join(userWorkflowsDir(), "canvas.ts"),
    `export default {id:"user/approval",title:"Test",canvasTask:true,async run(ctx){
 if(!ctx.canvas.exclusive)throw Error("Missing binding");
 return (await ctx.agent({id:"agent",task:"approval",backend:"canvas-approval",onPermission:req=>ctx.confirm(req.title)})).result;
 }}`,
  );
  const store = canvasStore();
  const workflowId = "user/approval";
  const { id } = store.create("p1", {
    title: "Approval",
    blocks: [{ id: "go", type: "workflow", label: "Go", workflowId, showAsk: true }],
  });
  store.close();
  const runs = "/api/workflows/runs";
  const { run } = await (
    await request(runs, "POST", {
      projectId: "p1",
      workflowId,
      canvas: { id, blockId: "go", baseRevision: 1, newTask: true },
    })
  ).json();
  const path = runs + "/" + run.id;
  const read = async () => (await (await request(path)).json()).run;
  const pending = await until(async () => {
    const next = await read();
    return next.pending && next;
  });
  expect(judge.mock.calls.map(([action]) => action.tool)).toEqual(["read", "write"]);
  expect(pending.pending).toMatchObject({
    prompt: "Write?",
    judge: { score: 4, reason: "Запись" },
  });
  const jobPath = "/api/agent/jobs/" + pending.steps[0].jobId;
  const { job } = await (await request(jobPath)).json();
  const card = job.pending[0].id;
  expect(
    (await request("/api/agent/tool-result", "POST", { id: card, output: { allow: true } })).status,
  ).toBe(410);
  expect((await request(jobPath + "/answer", "POST", { request: card, allow: true })).ok).toBe(
    false,
  );
  expect(run.canvas.templateId).toBe(id);
  expect(run.canvas.id).not.toBe(id);
  const body = {
    action: "answer",
    value: "no",
    rev: pending.rev,
    canvasId: run.canvas.id,
    blockId: "go",
  };
  expect((await request(path + "/canvas", "POST", { ...body, canvasId: id })).status).toBe(409);
  expect((await request(path + "/answer", "POST", body)).status).toBe(409);
  const answers = await Promise.all([1, 2].map(() => request(path + "/canvas", "POST", body)));
  expect(answers.filter((r) => r.ok)).toHaveLength(1);
  const done = await until(async () => {
    const next = await read();
    return next.endedAt && next;
  });
  expect(done.output).toBe("false");
  await until(
    async () =>
      (
        await request(path + "/canvas", "POST", {
          ...body,
          action: "discard",
          worktreeId: done.taskWorktree.id,
        })
      ).ok,
  );
});
