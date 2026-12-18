import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, onTestFinished, test } from "vite-plus/test";
import {
  RESTART_PROJECTS_ENV,
  captureRunningProjects,
  parseRestartProjects,
  serializeRestartProjects,
} from "@ai-projector/core/modules/project/index.ts";
import { restartAfterExit, waitForProcessExit } from "../app/restart.ts";
import { handleApi } from "../../server/app/api.ts";
import { buildRestartEnv, restoreRestartedProjects } from "../../server/modules/restart/index.ts";

async function sleeper() {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  await once(child, "spawn");
  onTestFinished(() => child.kill());
  return child;
}

test("restart launches exactly once after both old server and desktop have exited", async () => {
  const server = await sleeper();
  const desktop = await sleeper();
  let launches = 0;
  const restarting = restartAfterExit(server.pid, desktop.pid, () => {
    launches++;
  });
  await sleep(100);
  expect(launches, "do not reuse the old server").toBe(0);
  const exited = once(server, "exit");
  server.kill();
  await exited;
  await sleep(100);
  expect(launches, "do not reuse the old tray").toBe(0);
  const desktopExited = once(desktop, "exit");
  desktop.kill();
  await desktopExited;
  await restarting;
  expect(launches).toBe(1);
});

test("restart refuses to launch a replacement while shutdown is stuck", async () => {
  const child = await sleeper();
  await expect(waitForProcessExit(child.pid, 80)).rejects.toThrow(/не завершился/);
  expect(child.exitCode).toBe(null);
});

test("restart endpoint rejects foreign origins and hosts before starting a worker", async () => {
  const previousRestart = Object.getOwnPropertyDescriptor(globalThis, "projectorRestart");
  let restartAttempts = 0;
  // Even a broken access guard must not reach the user's real desktop or launcher.
  Object.defineProperty(globalThis, "projectorRestart", {
    configurable: true,
    get() {
      restartAttempts++;
      throw new Error("Restart worker disabled in guard test");
    },
  });
  onTestFinished(() => {
    if (previousRestart) Object.defineProperty(globalThis, "projectorRestart", previousRestart);
    else delete globalThis.projectorRestart;
  });
  const previousNetwork = process.env.PROJECTOR_NETWORK;
  process.env.PROJECTOR_NETWORK = "local";
  onTestFinished(() => {
    if (previousNetwork === undefined) delete process.env.PROJECTOR_NETWORK;
    else process.env.PROJECTOR_NETWORK = previousNetwork;
  });
  const server = createServer((req, res) => {
    void handleApi(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/app/restart`;
  for (const headers of [{ Origin: "https://foreign.example" }, { Host: "foreign.example" }]) {
    // fetch overrides Host; a raw HTTP request exercises the actual guard.
    const status = await new Promise((resolve, reject) => {
      const req = request(url, { method: "POST", headers }, (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode));
      });
      req.once("error", reject);
      req.end();
    });
    expect(status).toBe(403);
  }
  expect(restartAttempts).toBe(0);
});

const snapshot = (projectId, status, commandId = "dev") => ({
  projectId,
  commandId,
  commandName: commandId,
  terminalId: status === "idle" ? null : `term-${projectId}`,
  status,
  pid: status === "idle" ? null : 1000,
  url: null,
  startedAt: null,
  exitCode: status === "error" ? 1 : null,
});

const projectFixture = (id, name = id) => ({
  id,
  name,
  path: `/tmp/${id}`,
  url: "http://localhost:3000",
  icon: "",
  mode: "window",
  defaultCommandId: "dev",
  commands: [
    { id: "dev", name: "Dev", cmd: "echo dev", mode: "window" },
    { id: "preview", name: "Preview", cmd: "echo preview" },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
});

test("restart captures only running and starting projects and clears stale env when none run", () => {
  const captured = captureRunningProjects([
    snapshot("app-running", "running", "preview"),
    snapshot("app-starting", "starting", null),
    snapshot("app-idle", "idle", "dev"),
    snapshot("app-error", "error", "dev"),
    snapshot("app-stopping", "stopping", "dev"),
    snapshot("app-running", "running", "dev"),
  ]);
  expect(captured).toStrictEqual([
    { projectId: "app-running", commandId: "preview" },
    { projectId: "app-starting" },
    { projectId: "app-running", commandId: "dev" },
  ]);

  const withRunning = buildRestartEnv(
    { PATH: "/usr/bin" },
    [snapshot("app-running", "running", "preview"), snapshot("app-error", "error", "dev")],
    4177,
  );
  expect(parseRestartProjects(withRunning[RESTART_PROJECTS_ENV])).toStrictEqual([
    { projectId: "app-running", commandId: "preview" },
  ]);

  const withoutRunning = buildRestartEnv(
    { [RESTART_PROJECTS_ENV]: withRunning[RESTART_PROJECTS_ENV] },
    [snapshot("app-idle", "idle"), snapshot("app-error", "error")],
    4177,
  );
  expect(withoutRunning[RESTART_PROJECTS_ENV]).toBeUndefined();
  expect(parseRestartProjects("{bad-json")).toStrictEqual([]);
  expect(parseRestartProjects(JSON.stringify([null, 42, { projectId: "" }]))).toStrictEqual([]);
  const multi = serializeRestartProjects([
    { projectId: "app", commandId: "front" },
    { projectId: "app", commandId: "back" },
    { projectId: "app", commandId: "front" },
  ]);
  expect(parseRestartProjects(multi)).toStrictEqual([
    { projectId: "app", commandId: "front" },
    { projectId: "app", commandId: "back" },
  ]);
});

test("restoreRestartedProjects consumes env synchronously, waits for before hook, and isolates errors", async () => {
  const env = {
    [RESTART_PROJECTS_ENV]: serializeRestartProjects([
      { projectId: "first", commandId: "preview" },
      { projectId: "first", commandId: "dev" },
      { projectId: "missing", commandId: "dev" },
      { projectId: "broken", commandId: "dev" },
      { projectId: "already-up", commandId: "dev" },
      { projectId: "second" },
    ]),
  };
  let releaseBefore;
  const before = new Promise((resolve) => {
    releaseBefore = resolve;
  });
  const calls = [];
  const restoring = restoreRestartedProjects({
    env,
    before,
    force: true,
    loadProjects: async () => [
      projectFixture("first"),
      projectFixture("broken"),
      projectFixture("already-up"),
      projectFixture("second"),
    ],
    getSnapshot: (id) =>
      id === "already-up" ? snapshot(id, "running", "dev") : snapshot(id, "idle", null),
    startProject: (project, commandId, mode) => {
      if (project.id === "broken") throw new Error("boom");
      calls.push({ id: project.id, commandId, mode });
      return snapshot(project.id, "running", commandId ?? project.defaultCommandId);
    },
  });

  // Env var must be cleared synchronously before any async work so child processes never inherit it.
  expect(env[RESTART_PROJECTS_ENV]).toBeUndefined();
  await sleep(20);
  expect(calls).toStrictEqual([]);

  releaseBefore();
  const started = await restoring;
  expect(started).toStrictEqual(["first", "second"]);
  expect(calls).toStrictEqual([
    { id: "first", commandId: "preview", mode: "server" },
    { id: "first", commandId: "dev", mode: "server" },
    { id: "second", commandId: undefined, mode: "server" },
  ]);
});

test("restoreRestartedProjects does nothing on normal startup without handoff env", async () => {
  let loaded = false;
  const started = await restoreRestartedProjects({
    env: {},
    force: true,
    loadProjects: async () => {
      loaded = true;
      return [projectFixture("first")];
    },
    startProject: () => {
      throw new Error("must not start projects without restart handoff");
    },
  });
  expect(started).toStrictEqual([]);
  expect(loaded).toBe(false);
});
