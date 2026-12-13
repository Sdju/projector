import { EventEmitter } from "node:events";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

vi.mock("../app/api.ts", () => ({ handleApi: vi.fn() }));
vi.mock("../../core/modules/os/index.ts", () => ({
  os: { capabilities: { nativeDesktop: false }, clearSessionEnv: vi.fn() },
  PARENT_SESSION_ENV: [],
}));
vi.mock("../modules/ide/index.ts", () => ({
  ensureIdeMcpToken: vi.fn().mockResolvedValue(undefined),
  bindIdeCommandEvents: () => () => {},
}));
vi.mock("../modules/workspace/index.ts", () => ({
  bindWorkspaceEvents: () => () => {},
}));
vi.mock("../modules/window/index.ts", () => ({}));
vi.mock("../modules/terminal/index.ts", () => ({ attachTerminalServer: vi.fn() }));
vi.mock("../modules/terminal-control/index.ts", () => ({
  attachSharedTerminalServer: vi.fn(),
  attachTerminalControlServer: vi.fn(),
}));
vi.mock("../modules/agent/index.ts", () => ({
  recoverJobs: vi.fn().mockResolvedValue(undefined),
  reconcileStaleRuns: vi.fn().mockResolvedValue(0),
  pruneRuns: vi.fn().mockResolvedValue(undefined),
  bindAgentEventStreams: () => () => {},
  startChatResume: vi.fn(),
  stopUnavailableHostedAgents: vi.fn().mockResolvedValue(undefined),
  // The limits watch enumerates providers; the composition is mocked in this test.
  listAgentBackends: () => [],
  agentUsageProvider: () => undefined,
}));
vi.mock("../modules/environments/index.ts", () => ({
  reconcileOnStartup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../modules/workflows/index.ts", () => ({
  reconcileStaleWorkflowRuns: vi.fn().mockResolvedValue(0),
}));
vi.mock("../app/agents.ts", () => ({
  registerBuiltinAgents: vi.fn(),
  ensureAgentsReady: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../app/widgets.ts", () => ({ registerBuiltinWidgetDefinitions: vi.fn() }));
vi.mock("../app/features.ts", () => ({ registerBuiltinAgentFeatures: vi.fn() }));
vi.mock("../modules/access/index.ts", () => ({}));
vi.mock("../modules/browser/index.ts", () => ({
  attachBrowserProxy: vi.fn(),
  attachBrowserProxyApi: vi.fn(),
}));

test("config reload replaces the exit hook and releases the previous module callback", async () => {
  const initial = process.listeners("exit");
  const previousHook = globalThis.projectorExitHook;
  const previousMode = globalThis.projectorRuntimeMode;
  onTestFinished(() => {
    for (const hook of process.listeners("exit"))
      if (!initial.includes(hook)) process.off("exit", hook);
    for (const hook of initial)
      if (!process.listeners("exit").includes(hook)) process.on("exit", hook);
    if (previousHook) globalThis.projectorExitHook = previousHook;
    else delete globalThis.projectorExitHook;
    if (previousMode) globalThis.projectorRuntimeMode = previousMode;
    else delete globalThis.projectorRuntimeMode;
  });
  let old;
  let clearInstance;
  for (let i = 0; i < 6; i++) {
    vi.resetModules();
    vi.doMock("../modules/instance/index.ts", () => ({
      clearInstance: vi.fn(),
      writeInstance: vi.fn().mockResolvedValue(undefined),
    }));
    const { bindRuntime } = await import("../app/plugin.ts");
    clearInstance = (await import("../modules/instance/index.ts")).clearInstance;
    const server = new EventEmitter();
    server.address = () => ({ port: 4321 });
    bindRuntime(server, "dev");
    server.emit("listening");
    expect(process.listenerCount("exit")).toBe(initial.length + (previousHook ? 0 : 1));
    // The hook wraps `clearInstance` with the shutdown log, so it is a fresh function per reload.
    const hook = globalThis.projectorExitHook;
    expect(hook).toEqual(expect.any(Function));
    expect(hook).not.toBe(clearInstance);
    if (old) expect(process.listeners("exit")).not.toContain(old);
    old = hook;
  }
  old?.();
  expect(clearInstance).toHaveBeenCalledOnce();
});
