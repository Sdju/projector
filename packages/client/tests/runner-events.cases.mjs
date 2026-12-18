import { afterEach, expect, test, vi } from "vite-plus/test";

afterEach(() => {
  delete globalThis[Symbol.for("projector.page-events")];
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

test.each(["shared", "legacy", "fallback"])(
  "%s transport delivers each chunk once after runner module reloads",
  async (mode) => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { search: mode === "legacy" ? "?eventsTransport=legacy" : "" });
    vi.stubGlobal("addEventListener", vi.fn());
    const sources = [];
    const workers = [];
    vi.stubGlobal(
      "EventSource",
      class extends EventTarget {
        constructor() {
          super();
          sources.push(this);
        }
      },
    );
    vi.stubGlobal(
      "SharedWorker",
      class {
        port = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn(), onmessage: null };
        constructor() {
          workers.push(this);
        }
      },
    );
    const oldHandler = vi.fn();
    const { connectEvents } = await import("../modules/runner/lib/events.ts");
    connectEvents("page", oldHandler);
    if (mode === "shared") workers[0].port.onmessage({ data: { type: "ready" } });
    if (mode === "fallback") await vi.advanceTimersByTimeAsync(8000);

    const chunks = [];
    const handler = (_name, data) => chunks.push(JSON.parse(data).text);
    // Re-evaluate the module, just as HMR does while an answer is streaming.
    for (let i = 0; i < 4; i++) {
      vi.resetModules();
      const reloaded = await import("../modules/runner/lib/events.ts");
      reloaded.connectEvents("page", handler);
    }
    for (const text of ["Ре", "ализовал", " раздел"]) {
      const data = JSON.stringify({ text });
      for (const worker of workers)
        worker.port.onmessage({ data: { type: "event", name: "agent", data } });
      for (const source of sources) {
        const event = new Event("agent");
        Object.assign(event, { data });
        source.dispatchEvent(event);
      }
    }
    expect(chunks.join("")).toBe("Реализовал раздел");
    expect(oldHandler).not.toHaveBeenCalled();
    expect(workers).toHaveLength(mode === "legacy" ? 0 : 1);
    expect(sources).toHaveLength(mode === "shared" ? 0 : 1);
  },
);

test("a scenario returns its terminal ID without overwriting a newer exit status", async () => {
  const { useProjects } = await import("../modules/project/index.ts");
  const { useRunner } = await import("../modules/runner/model/session.ts");
  const catalog = useProjects();
  const runner = useRunner();
  const project = {
    id: "runner-probe",
    defaultCommandId: "dev",
    commands: [{ id: "dev", name: "Dev", cmd: "npm run dev" }],
  };
  catalog.ingest(project);
  const running = {
    projectId: project.id,
    commandId: "dev",
    commandName: "Dev",
    terminalId: "terminal-1",
    status: "running",
    pid: 4321,
    url: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    exitCode: null,
  };
  const exited = { ...running, status: "error", pid: null, exitCode: 1 };
  const fetch = vi.fn(async (_url, options = {}) => {
    if (options.method === "POST") {
      // The exit event is processed before the pending start response.
      catalog.applyRuntime(exited);
      return Response.json({ runtime: running, processes: [running] });
    }
    return Response.json({ project: { ...project, runtime: exited, processes: [exited] } });
  });
  vi.stubGlobal("fetch", fetch);
  expect(await runner.start(project.id, "dev", "server")).toMatchObject(running);
  expect(catalog.projects.value[0].runtime).toEqual(exited);
  expect(catalog.projects.value[0].processes).toEqual([exited]);
  expect(await runner.status(project.id)).toEqual({
    runtime: exited,
    processes: [exited],
    defaultCommandId: "dev",
    commands: [{ id: "dev", name: "Dev" }],
  });
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/projects/runner-probe",
    expect.objectContaining({ cache: "no-store" }),
  );
});

test("runner keeps several scenario snapshots for one project", async () => {
  const { useProjects } = await import("../modules/project/index.ts");
  const { useRunner } = await import("../modules/runner/model/session.ts");
  const catalog = useProjects();
  const runner = useRunner();
  const project = {
    id: "runner-multi",
    defaultCommandId: "dev",
    commands: [
      { id: "dev", name: "Frontend", cmd: "npm run dev" },
      { id: "api", name: "Backend", cmd: "npm run api" },
    ],
  };
  catalog.ingest(project);
  const snapshot = (commandId, status = "running", extra = {}) => ({
    projectId: project.id,
    commandId,
    commandName: commandId === "dev" ? "Frontend" : "Backend",
    terminalId: `terminal-${commandId}`,
    status,
    pid: status === "running" ? 100 : null,
    url: null,
    startedAt: "2026-01-01T00:00:00.000Z",
    exitCode: null,
    ...extra,
  });
  const fetch = vi.fn(async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : {};
    if (url.endsWith("/start") && body.commandId === "dev")
      return Response.json({ runtime: snapshot("dev"), processes: [snapshot("dev")] });
    if (url.endsWith("/start") && body.commandId === "api")
      return Response.json({
        runtime: snapshot("api"),
        processes: [snapshot("dev"), snapshot("api")],
      });
    if (url.endsWith("/stop") && body.commandId === "dev")
      return Response.json({
        runtime: snapshot("dev", "stopping"),
        processes: [snapshot("dev", "stopping"), snapshot("api")],
      });
    if (url.endsWith("/stop"))
      return Response.json({
        runtime: snapshot("api", "stopping"),
        processes: [snapshot("dev", "idle"), snapshot("api", "stopping")],
      });
    throw new Error(`unexpected request: ${options.method ?? "GET"} ${url}`);
  });
  vi.stubGlobal("fetch", fetch);

  await runner.start(project.id, "dev");
  await runner.start(project.id, "api");
  let item = catalog.projects.value[0];
  expect(item.processes?.map((entry) => [entry.commandId, entry.status])).toEqual([
    ["dev", "running"],
    ["api", "running"],
  ]);
  expect(item.runtime?.commandId).toBe("api");

  catalog.applyRuntime(snapshot("dev", "running", { url: "http://localhost:3000/" }));
  item = catalog.projects.value[0];
  expect(item.processes).toHaveLength(2);
  expect(item.processes?.find((entry) => entry.commandId === "dev")?.url).toBe(
    "http://localhost:3000/",
  );
  expect(item.processes?.find((entry) => entry.commandId === "api")?.status).toBe("running");

  for (const action of ["status", "stop"]) {
    const stale = { runtime: snapshot("api"), processes: [snapshot("dev"), snapshot("api")] };
    fetch.mockResolvedValueOnce(
      Response.json(action === "status" ? { project: { ...project, ...stale } } : stale),
    );
    const pending = runner[action](project.id);
    catalog.applyRuntime(snapshot("dev", "idle"));
    await pending;
    expect(item.processes[0].status).toBe("idle");
    catalog.applyRuntime(snapshot("dev"));
  }

  await runner.stop(project.id, "dev");
  expect(fetch).toHaveBeenLastCalledWith(
    `/api/projects/${project.id}/stop`,
    expect.objectContaining({ body: JSON.stringify({ commandId: "dev" }) }),
  );
  item = catalog.projects.value[0];
  expect(item.processes?.map((entry) => [entry.commandId, entry.status])).toEqual([
    ["dev", "stopping"],
    ["api", "running"],
  ]);
  expect(item.runtime?.commandId).toBe("api");

  await runner.stop(project.id);
  item = catalog.projects.value[0];
  expect(item.processes?.map((entry) => [entry.commandId, entry.status])).toEqual([
    ["dev", "idle"],
    ["api", "stopping"],
  ]);
  expect(item.runtime?.commandId).toBe("api");
});

test("project run commands validate arguments and gate availability by runtime state", async () => {
  const { createRenderer, defineComponent, h, provide, ref } = await import("vue");
  const { createCommandService } = await import("../../core/modules/ide/index.ts");
  const { commandHostKey } = await import("../modules/ui/commands/commands.ts");
  const { useProjectRunCommands } = await import("../modules/runner/model/commands.ts");

  const service = createCommandService();
  const baseRuntime = {
    projectId: "run-cmd-project",
    commandId: "dev",
    commandName: "Dev",
    terminalId: null,
    status: "idle",
    pid: null,
    url: null,
    startedAt: null,
    exitCode: null,
  };
  const project = ref({
    id: "run-cmd-project",
    defaultCommandId: "dev",
    commands: [{ id: "dev", name: "Dev", cmd: "npm run dev" }],
    runtime: baseRuntime,
    processes: [],
  });

  let scope;
  const Child = defineComponent({
    setup() {
      scope = useProjectRunCommands(() => project.value).scope;
      return () => null;
    },
  });
  const Root = defineComponent({
    setup() {
      provide(commandHostKey, {
        revision: ref(0),
        createScope: (id, context) => service.createScope(id, context),
        reportError: vi.fn(),
      });
      return () => h(Child);
    },
  });
  const noop = () => {};
  const renderer = createRenderer({
    patchProp: noop,
    insert: noop,
    remove: noop,
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: noop,
    setElementText: noop,
    parentNode: () => null,
    nextSibling: () => null,
  });
  const app = renderer.createApp(Root);
  app.mount({});

  try {
    expect(scope.describe("ide.project.runtime.status")?.enabled).toBe(true);
    expect(scope.describe("ide.project.run.start")?.enabled).toBe(true);
    expect(scope.describe("ide.project.run.stop")?.enabled).toBe(false);
    expect(scope.describe("ide.project.run.open")?.enabled).toBe(false);

    await expect(scope.executeCommand("ide.project.run.start", { command: "   " })).rejects.toThrow(
      "Укажите id сценария",
    );
    await expect(
      scope.executeCommand("ide.project.run.start", { mode: "invalid" }),
    ).rejects.toThrow("mode должен быть server или window");

    project.value = { ...project.value, commands: [] };
    expect(scope.describe("ide.project.run.start")?.enabled).toBe(false);

    project.value = {
      ...project.value,
      commands: [{ id: "dev", name: "Dev", cmd: "npm run dev" }],
      runtime: { ...baseRuntime, status: "stopping" },
      processes: [{ ...baseRuntime, status: "stopping" }],
    };
    expect(scope.describe("ide.project.run.start")?.enabled).toBe(false);
    expect(scope.describe("ide.project.run.stop")?.enabled).toBe(false);

    project.value = {
      ...project.value,
      runtime: { ...baseRuntime, status: "running" },
      processes: [{ ...baseRuntime, status: "running" }],
    };
    expect(scope.describe("ide.project.run.start")?.enabled).toBe(false);
    expect(scope.describe("ide.project.run.stop")?.enabled).toBe(true);
    expect(scope.describe("ide.project.run.open")?.enabled).toBe(true);

    project.value = {
      ...project.value,
      commands: [
        { id: "dev", name: "Dev", cmd: "npm run dev" },
        { id: "api", name: "API", cmd: "npm run api" },
      ],
    };
    expect(scope.describe("ide.project.run.start")?.enabled).toBe(true);
    await expect(scope.executeCommand("ide.project.run.stop", { command: "   " })).rejects.toThrow(
      "Укажите id сценария",
    );

    project.value = undefined;
    expect(scope.describe("ide.project.runtime.status")?.enabled).toBe(false);
    expect(scope.describe("ide.project.run.start")?.enabled).toBe(false);
  } finally {
    app.unmount();
  }
});
