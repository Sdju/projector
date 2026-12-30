import { createServer } from "node:http";
import { mkdtemp, rm, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { normalizeAgentRouter } from "../../core/modules/agent-router/index.ts";
import { normalizeAgentRole, snapshotOfRole } from "../../core/modules/agent-role/index.ts";
import {
  routersFile,
  clearRouterCooldowns,
  createAgentRouter,
  deleteAgentRouter,
  readAgentRouter,
  resolveAgentRoute,
  routerSettings,
  saveAgentRouter,
  utilityOf,
} from "../modules/agent-routers/index.ts";
import { prepareCandidates } from "../modules/agent-routers/telemetry.ts";
import { registerAgentBackend, unregisterAgentBackend } from "../modules/agent/index.ts";
import { antigravityBackend } from "../modules/agents/antigravity/index.ts";
import { opencodeBackend } from "../modules/agents/opencode/index.ts";
import { closeAnalyticsStore } from "../modules/usage-analytics/index.ts";
import { createAgents as createCursorAgents } from "../../../plugins/cursor/src/index.ts";
import { projectorBackend, runProjector } from "../modules/agents/projector/projector-backend.ts";
import { runProjectorTask } from "../modules/agents/projector/projector-task.ts";
import {
  clearProviderUsageCache,
  registerProviderUsage,
  saveProviders,
} from "../modules/providers/index.ts";
import { scriptedModel } from "../../../tests/helpers/scripted-model.mjs";

const now = Date.parse("2026-12-06T12:00:00Z");

function resolved(providerId, model, extra = {}) {
  return {
    id: providerId,
    name: providerId,
    kind: "custom",
    thinkingStyle: "none",
    thinking: false,
    url: "http://provider.invalid",
    model: `${model}-upstream`,
    modelName: model,
    contextTokens: 128_000,
    apiKey: "",
    ...extra,
  };
}

function usage(quotas, credits = null, checkedAt = now) {
  return {
    status: "ready",
    period: null,
    currency: null,
    spend: null,
    quotas,
    plan: null,
    credits,
    checkedAt,
    message: null,
  };
}

beforeAll(() => {
  // builtin: false lets afterAll unregister it (the registry refuses to remove built-in backends).
  registerAgentBackend({ ...projectorBackend, builtin: false }, { asDefault: false });
});
afterAll(() => {
  unregisterAgentBackend(projectorBackend.id);
});

describe("agent router contract & role binding", () => {
  it("validates candidates, rejects empty providerId in provider:model and binds routerId to chat roles", () => {
    expect(
      normalizeAgentRouter({
        id: "router-bad",
        name: "Bad",
        strategy: "cascade",
        candidates: [{ id: "c1", backend: "projector", selection: { provider: ":only-model" } }],
      }),
    ).toBeUndefined();

    const valid = normalizeAgentRouter({
      id: "router-review",
      name: "Smart Review",
      strategy: "cascade",
      candidates: [
        { id: "fast", backend: "projector", selection: { provider: "qwen:flash" } },
        {
          id: "codex",
          backend: "codex",
          selection: { model: "gpt-5" },
        },
      ],
    });
    expect(valid?.candidates).toHaveLength(2);

    const role = normalizeAgentRole({
      id: "role-reviewer",
      name: "Ревьюер",
      kind: "chat",
      agent: "projector",
      routerId: "router-review",
      selection: {},
    });
    expect(role?.routerId).toBe("router-review");
    expect(snapshotOfRole(role).routerId).toBe("router-review");

    const service = normalizeAgentRole({
      id: "doctor",
      name: "Доктор",
      kind: "service",
      agent: "projector",
      routerId: "router-review",
      selection: {},
    });
    expect(service?.routerId).toBe("router-review");
    expect(snapshotOfRole(service).routerId).toBe("router-review");
  });
});

describe("router store & Projector failover execution", () => {
  let dir;
  let oldEnv;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "projector-agent-router-"));
    oldEnv = Object.fromEntries(
      ["XDG_DATA_HOME", "PROVIDERS_SECRET", "OPENAI_URL", "OPENAI_API_KEY", "OPENAI_MODEL"].map(
        (k) => [k, process.env[k]],
      ),
    );
    process.env.XDG_DATA_HOME = join(dir, "data");
    process.env.PROVIDERS_SECRET = "router-test";
    delete process.env.OPENAI_URL;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_MODEL;
    clearRouterCooldowns();
    clearProviderUsageCache();
  });

  afterEach(async () => {
    closeAnalyticsStore();
    clearRouterCooldowns();
    clearProviderUsageCache();
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("routes Antigravity from the watch snapshot", async () => {
    const checkedAt = Date.now();
    const backend = {
      ...antigravityBackend,
      id: "antigravity-router-test",
      builtin: false,
      // The router asks the same watch as the UI: the agent's provider is the only specific part.
      usage: {
        kind: "function",
        read: () => ({
          status: "ready",
          checkedAt,
          windows: { geminiWeekly: { usedPercent: 40, resetsAt: checkedAt / 1000 + 3600 } },
        }),
      },
    };
    registerAgentBackend(backend, { asDefault: false });
    try {
      const router = normalizeAgentRouter({
        id: "manual-limits",
        name: "Manual limits",
        strategy: "pace",
        unknownQuota: "skip",
        candidates: [{ id: "gemini", backend: backend.id, selection: { model: "gemini-pro" } }],
      });
      const result = await resolveAgentRoute(
        router,
        { message: "review" },
        { assertRunnable: () => {}, now: () => checkedAt + 1000 },
      );
      expect(result.targets[0]?.reason).toContain("Gemini · неделя · потрачено 40%");
      await expect(
        resolveAgentRoute(
          router,
          { message: "review" },
          { assertRunnable: () => {}, now: () => checkedAt + 16 * 60_000 },
        ),
      ).rejects.toThrow(/График расхода неизвестен/);
    } finally {
      unregisterAgentBackend(backend.id);
    }
  });

  it("starts empty and migrates explicit lists without activating old conditional routes", async () => {
    expect((await routerSettings()).routers).toEqual([]);
    expect(await readAgentRouter("auto")).toBeUndefined();
    const list = {
      id: "router-list",
      name: "List",
      strategy: "priority",
      candidates: [{ id: "c", backend: "codex", tier: "deep" }],
    };
    const conditional = { ...list, id: "router-conditional", rules: [{ require: true }] };
    const old = {
      version: 1,
      routers: [list, conditional],
      builtinAuto: { name: "Auto", autoDiscover: true },
    };
    await mkdir(dirname(routersFile()), { recursive: true });
    await writeFile(routersFile(), JSON.stringify(old));
    expect((await routerSettings()).routers).toEqual([
      {
        id: list.id,
        name: list.name,
        strategy: "ordered",
        candidates: [{ id: "c", backend: "codex" }],
      },
    ]);
    expect(JSON.parse(await readFile(routersFile(), "utf8"))).toEqual(old);
    await createAgentRouter({ name: "New", strategy: "pace", candidates: list.candidates });
    expect(JSON.parse(await readFile(routersFile(), "utf8")).archived).toEqual([
      old.builtinAuto,
      list,
      conditional,
    ]);
    await expect(createAgentRouter(list)).rejects.toThrow(/Некорректный/);
    await expect(createAgentRouter({ ...conditional, strategy: "ordered" })).rejects.toThrow(
      /Некорректный/,
    );
  });

  it("persists CRUD operations in routers.json", async () => {
    const created = await createAgentRouter({
      name: "Smart Review",
      strategy: "cascade",
      candidates: [{ id: "main", backend: "projector", selection: { provider: "one:model" } }],
    });
    expect(created.created?.id).toMatch(/^router-/);
    expect((await readAgentRouter(created.created.id))?.name).toBe("Smart Review");

    const updated = await saveAgentRouter(created.created.id, {
      name: "Updated Review",
      strategy: "ordered",
      candidates: [{ id: "main", backend: "projector", selection: { provider: "one:model" } }],
    });
    expect(updated.routers.find((r) => r.id === created.created.id)?.name).toBe("Updated Review");

    const afterDelete = await deleteAgentRouter(created.created.id);
    expect(afterDelete.routers.map((r) => r.id)).toEqual([]);
  });

  it("fails over on 429, records cooldown, and works in read-only task", async () => {
    let primaryCalls = 0;
    const primary = createServer((req, res) => {
      primaryCalls++;
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "quota exceeded", type: "rate_limit" } }));
    });
    await new Promise((r) => primary.listen(0, "127.0.0.1", r));
    const reserve = await scriptedModel([
      { text: "Ответ резерва", usage: { prompt_tokens: 10, completion_tokens: 5 } },
      { text: "Второй ход сразу в резерв" },
      { text: "Сводка task" },
    ]);
    const unregisterUsage = registerProviderUsage({
      kind: "custom",
      read: () => usage([]),
    });
    try {
      await saveProviders(
        {
          activeProviderId: "one",
          providers: [
            {
              id: "one",
              name: "One",
              kind: "custom",
              url: `http://127.0.0.1:${primary.address().port}`,
              enabled: true,
              models: [{ id: "one-up", alias: "model", contextTokens: 32_000 }],
            },
            {
              id: "two",
              name: "Two",
              kind: "custom",
              url: reserve.url,
              enabled: true,
              models: [
                {
                  id: "two-up",
                  alias: "model",
                  contextTokens: 64_000,
                  price: { input: 1, output: 2 },
                },
              ],
            },
          ],
        },
        { secret: "router-test" },
      );

      const { created: router } = await createAgentRouter({
        name: "Failover Router",
        strategy: "ordered",
        cooldownSeconds: 300,
        candidates: [
          { id: "main", backend: "projector", selection: { provider: "one:model" } },
          { id: "reserve", backend: "projector", selection: { provider: "two:model" } },
        ],
      });

      const events1 = [];
      await runProjector({
        message: "Первый ход",
        history: [],
        cwd: dir,
        routerId: router.id,
        emit: (event, data) => events1.push({ event, data }),
      });
      expect(primaryCalls).toBe(1);
      expect(events1.find((e) => e.event === "done")?.data.text).toBe("Ответ резерва");
      expect(events1.find((e) => e.event === "context")?.data.size).toBe(64_000);

      // Second turn skips `one` completely because cooldown was recorded!
      const events2 = [];
      await runProjector({
        message: "Второй ход",
        history: [],
        cwd: dir,
        routerId: router.id,
        emit: (event, data) => events2.push({ event, data }),
      });
      expect(primaryCalls).toBe(1);
      expect(events2.find((e) => e.event === "done")?.data.text).toBe("Второй ход сразу в резерв");

      // Read-only task inherits routerId from parentRole.
      const taskResult = await runProjectorTask({
        id: "task-1",
        description: "Проверить",
        prompt: "Верни сводку",
        cwd: dir,
        parentRole: {
          roleId: "role-reviewer",
          name: "Ревьюер",
          routerId: router.id,
          selection: {},
        },
        emit: () => {},
      });
      expect(taskResult.text).toBe("Сводка task");
    } finally {
      unregisterUsage();
      primary.closeAllConnections();
      await new Promise((r) => primary.close(r));
      await reserve.close();
    }
  });
});

describe("subscription cascades", () => {
  const candidates = ["first", "second", "third"].map((backend) => ({
    backend,
    id: backend,
    selection: { model: backend + "-model" },
  }));
  const windowAt = (usedPercent, hours) => ({ usedPercent, resetsAt: now / 1000 + hours * 3600 });
  const snapshot = (monthly) => ({ status: "ready", checkedAt: now, windows: { monthly } });
  const limits = {
    first: snapshot(windowAt(10, 696)),
    second: snapshot(windowAt(90, 1)),
    third: snapshot(windowAt(50, 360)),
  };
  async function route(strategy, values = limits, extra = {}, lastChoices = new Map()) {
    const { forcedScopes, ...routerExtra } = extra;
    const router = normalizeAgentRouter({
      id: "router-test",
      name: "Smart Model",
      strategy,
      candidates,
      ...routerExtra,
    });
    return resolveAgentRoute(
      router,
      { message: "ревью" },
      {
        now: () => now,
        agentLimits: async (id) => values[id.replace(/^quota-test-/, "")],
        isBackend: () => true,
        assertRunnable: () => {},
        cooldownUntil: () => undefined,
        lastChoices,
        ...(forcedScopes ? { forcedScopes: () => forcedScopes } : { forcedScopes: () => [] }),
      },
    );
  }
  const [cursorBackend] = createCursorAgents({
    createAcpBackend: ({ id }) => ({ id, label: id, run: async () => {} }),
  });
  const quotaBackends = [antigravityBackend, opencodeBackend, cursorBackend].map((backend) => ({
    ...backend,
    id: `quota-test-${backend.id}`,
    builtin: false,
  }));
  beforeEach(() => {
    for (const backend of quotaBackends) registerAgentBackend(backend, { asDefault: false });
  });
  afterEach(() => {
    for (const backend of quotaBackends) unregisterAgentBackend(backend.id);
  });

  it("lets an asynchronous selector reorder only available choices", async () => {
    const router = normalizeAgentRouter({
      id: "router-test",
      name: "Worker",
      strategy: "cascade",
      candidates,
    });
    const run = (select) =>
      resolveAgentRoute(
        router,
        { message: "review", allowedBackends: ["first", "third"] },
        {
          select,
          isBackend: () => true,
          assertRunnable: () => {},
          now: () => now,
          agentLimits: async (id) => limits[id],
        },
      );
    const result = await run(async (choices, context) => {
      expect(context.message).toBe("review");
      expect(choices.map((c) => c.id)).toEqual(["first", "third"]);
      expect(choices[0].pace.delta).toBeLessThan(0);
      return ["third", "first"];
    });
    expect(result.decision.chosen.backend).toBe("third");
    expect(result.decision.fallbacks[0].backend).toBe("first");
    for (const invalid of [["second", "first"], ["first", "first"], ["first"]]) {
      await expect(run(() => invalid)).rejects.toThrow(/ровно по одному/);
    }
  });
  it("spends the last 10% near reset before a fresh 90% and preserves the model", async () => {
    const { decision } = await route("pace");
    expect(decision.chosen.selection.model).toBe("second-model");
    expect(decision.fallbacks.map((f) => f.backend)).toEqual(["third", "first"]);
    expect((await route("ordered")).decision.chosen.backend).toBe("first");
    expect((await route("cascade")).decision.chosen.backend).toBe("first");
    expect(
      (await route("cascade", { ...limits, first: snapshot(windowAt(15, 696)) })).decision.chosen
        .backend,
    ).toBe("second");
    expect(
      (await route("cascade", { ...limits, first: snapshot(windowAt(50, 360)) })).decision.chosen
        .backend,
    ).toBe("first");
  });
  it("follows the senior schedule and only avoids junior windows below 10%", async () => {
    expect((await route("utility")).targets.map((t) => t.backend)).toEqual([
      "first",
      "third",
      "second",
    ]);
    const values = {
      ...limits,
      first: {
        ...limits.first,
        windows: { monthly: windowAt(40, 360), rolling: windowAt(70, 4.5) },
      },
    };
    expect((await route("pace", values)).decision.chosen.backend).toBe("second");
    expect((await route("utility", values)).decision.chosen.backend).toBe("first");
    values.first.windows.rolling.usedPercent = 97;
    expect((await route("utility", values)).decision.chosen.backend).toBe("third");
  });
  it("keeps the previous utility choice within the hysteresis band", async () => {
    const values = {
      ...limits,
      first: snapshot(windowAt(50, 360)),
      third: snapshot(windowAt(47, 360)),
    };
    const memory = new Map();
    expect((await route("utility", values, {}, memory)).decision.chosen.backend).toBe("first");
    memory.set("router-test", "third");
    expect((await route("utility", values, {}, memory)).decision.chosen.backend).toBe("third");
    values.third = snapshot(windowAt(55, 360));
    expect((await route("utility", values, {}, memory)).decision.chosen.backend).toBe("first");
    expect(memory.get("router-test")).toBe("first");
  });
  it("keeps the utility limits of the v4.1 model", () => {
    const monthly = { name: "monthly", periodSeconds: 2592000 };
    const score = (remainingPercent, hoursToReset, extra = {}) =>
      utilityOf({ windows: [{ ...monthly, remainingPercent, hoursToReset }], ...extra });
    expect(score(10, 100).fear).toBe(0);
    expect(score(5, 100).fear).toBeGreaterThan(score(8, 100).fear);
    expect(score(5, 0.01).fear).toBeLessThan(score(5, 100).fear);
    expect(score(50, 360).utility).toBeCloseTo(0.5 + 0.003 * Math.sqrt(0.5));
    expect(score(60, 360).utility).toBeGreaterThan(score(50, 360).utility);
    expect(score(50, 300).utility).toBeGreaterThan(score(50, 400).utility);
    expect(score(50, undefined).utility).toBe(0);
    expect(score(50, 10, { preferred: true }).utility - score(50, 10).utility).toBeCloseTo(0.1);
    expect(utilityOf({})).toBeUndefined();
  });
  it("separates Gemini and third-party budgets and only applies Go to OpenCode Go", async () => {
    const values = {
      antigravity: {
        status: "ready",
        checkedAt: now,
        windows: { geminiWeekly: windowAt(90, 1), thirdPartyRolling: windowAt(100, 3) },
      },
      opencode: snapshot(windowAt(100, 4)),
    };
    const models = ["claude", "gemini-pro", "other/model", "opencode-go/model"];
    const result = await route("pace", values, {
      candidates: models.map((model, i) => ({
        id: "c" + i,
        backend: i < 2 ? "quota-test-antigravity" : "quota-test-opencode",
        selection: { model },
      })),
    });
    expect(result.targets.map((t) => t.selection.model)).toEqual(["gemini-pro", "other/model"]);
  });
  it("separates Grok own models (auto) and third-party models (api) budgets for cursor", async () => {
    const values = {
      cursor: {
        status: "ready",
        checkedAt: now,
        windows: { auto: windowAt(3, 240), api: windowAt(95, 240) },
      },
      codex: snapshot(windowAt(50, 240)),
    };
    const thirdParty = await route("pace", values, {
      candidates: [
        {
          id: "grok-claude",
          backend: "quota-test-cursor",
          selection: { model: "claude-opus-5-5" },
        },
        { id: "codex", backend: "codex", selection: { model: "gpt-6.3" } },
      ],
    });
    expect(thirdParty.decision.chosen.candidateId).toBe("codex");
    const ownModel = await route("pace", values, {
      candidates: [
        { id: "grok-own", backend: "quota-test-cursor", selection: { model: "grok-4.6" } },
        { id: "codex", backend: "codex", selection: { model: "gpt-6.3" } },
      ],
    });
    expect(ownModel.decision.chosen.candidateId).toBe("grok-own");
    const exhaustedApi = await route(
      "ordered",
      {
        cursor: {
          status: "ready",
          checkedAt: now,
          windows: { auto: windowAt(3, 240), api: windowAt(100, 240) },
        },
      },
      {
        candidates: [
          {
            id: "grok-claude",
            backend: "quota-test-cursor",
            selection: { model: "claude-opus-5-5" },
          },
          { id: "grok-own", backend: "quota-test-cursor", selection: { model: "grok-4.6" } },
        ],
      },
    );
    expect(exhaustedApi.targets.map((t) => t.candidate.id)).toEqual(["grok-own"]);
  });
  it("forces a quota family ahead of pace, and two forces follow the router list", async () => {
    const values = {
      cursor: {
        status: "ready",
        checkedAt: now,
        windows: { auto: windowAt(3, 240), api: windowAt(95, 240) },
      },
    };
    const pair = {
      candidates: [
        {
          id: "grok-claude",
          backend: "quota-test-cursor",
          selection: { model: "claude-opus-5-5" },
        },
        { id: "grok-own", backend: "quota-test-cursor", selection: { model: "grok-4.6" } },
      ],
    };
    const forcedApi = await route("pace", values, {
      ...pair,
      forcedScopes: ["quota-test-cursor::Другие модели"],
    });
    expect(forcedApi.decision.chosen.candidateId).toBe("grok-claude");
    expect(forcedApi.decision.chosen.reason).toMatch(/Форсирован Другие/);
    const both = await route("pace", values, {
      ...pair,
      forcedScopes: ["quota-test-cursor::Другие модели", "quota-test-cursor::Модели Grok"],
    });
    expect(both.targets.map((t) => t.candidate.id)).toEqual(["grok-claude", "grok-own"]);
    const exhausted = await route(
      "pace",
      {
        cursor: {
          status: "ready",
          checkedAt: now,
          windows: { auto: windowAt(3, 240), api: windowAt(100, 240) },
        },
      },
      {
        ...pair,
        forcedScopes: ["quota-test-cursor::Другие модели"],
      },
    );
    expect(exhausted.decision.chosen.candidateId).toBe("grok-own");
  });
  it("uses provider credits only with a current period for pace", async () => {
    const router = normalizeAgentRouter({
      id: "router-provider",
      name: "Providers",
      strategy: "pace",
      candidates: ["fresh", "ending"].map((id) => ({
        id,
        backend: "projector",
        selection: { provider: id + ":model" },
      })),
    });
    const result = await resolveAgentRoute(
      router,
      { message: "" },
      {
        now: () => now,
        isBackend: () => true,
        assertRunnable: () => {},

        resolveProvider: async ({ providerId, model }) => resolved(providerId, model),
        usage: async (id) => {
          const end = now + (id === "fresh" ? 696 : 1) * 3600000;
          return {
            ...usage([], { remaining: id === "fresh" ? 90 : 10, total: 100 }),
            period: {
              from: new Date(end - 720 * 3600000).toISOString(),
              to: new Date(end).toISOString(),
            },
          };
        },
      },
    );
    expect(result.decision.chosen.candidateId).toBe("ending");
  });
  it("paces provider windows without a billing period", async () => {
    const router = normalizeAgentRouter({
      id: "router-provider-windows",
      name: "Provider windows",
      strategy: "pace",
      unknownQuota: "skip",
      candidates: [{ id: "go", backend: "projector", selection: { provider: "go:model" } }],
    });
    const result = await resolveAgentRoute(
      router,
      { message: "" },
      {
        now: () => now,
        isBackend: () => true,
        assertRunnable: () => {},
        resolveProvider: async ({ providerId, model }) => resolved(providerId, model),
        cooldownUntil: () => undefined,
        forcedScopes: () => [],
        lastChoices: new Map(),
        usage: async () => ({
          status: "ready",
          period: null,
          currency: null,
          spend: null,
          quotas: [],
          windows: [
            {
              name: "rolling",
              label: "5 часов",
              usedPercent: 10,
              resetsAt: now / 1000 + 4.5 * 3600,
              limited: false,
            },
            {
              name: "weekly",
              label: "Неделя",
              usedPercent: 20,
              resetsAt: now / 1000 + 100 * 3600,
              limited: false,
            },
            {
              name: "monthly",
              label: "Месяц",
              usedPercent: 30,
              resetsAt: now / 1000 + 500 * 3600,
              limited: false,
            },
          ],
          plan: "OpenCode Go",
          credits: null,
          checkedAt: now,
          message: null,
        }),
      },
    );
    expect(result.decision.chosen.candidateId).toBe("go");
    expect(result.decision.chosen.reason).toMatch(/потрачено/);
  });
  it("uses the tightest active window and excludes exhausted subscriptions", async () => {
    const values = {
      ...limits,
      second: { ...limits.second, windows: { ...limits.second.windows, rolling: windowAt(99, 4) } },
    };
    expect((await route("pace", values)).decision.chosen.backend).toBe("third");
    values.second.windows.rolling.usedPercent = 100;
    expect((await route("ordered", values)).targets.map((t) => t.backend)).toEqual([
      "first",
      "third",
    ]);
  });
  it("treats a known quota without a reset time as a fresh full period", async () => {
    const values = {
      first: snapshot({ usedPercent: 0, resetsAt: null }),
      second: snapshot(windowAt(50, 360)),
      third: { status: "ready", checkedAt: now, windows: {} },
    };
    for (const strategy of ["utility", "pace", "cascade"]) {
      const result = await route(strategy, values, { unknownQuota: "skip" });
      expect(result.targets.map((target) => target.backend)).toEqual(["first", "second"]);
      expect(result.decision.evaluations).toContainEqual(
        expect.objectContaining({
          candidateId: "first",
          eligible: true,
          reason: expect.stringContaining("потрачено 0%, по плану 0%"),
        }),
      );
    }
  });
  it("keeps stale, reset and missing limits last or skips them", async () => {
    const values = {
      first: { ...limits.first, checkedAt: now - 3600000 },
      second: snapshot(windowAt(100, -1)),
      third: limits.first,
    };
    expect((await route("pace", values)).targets.map((t) => t.backend)).toEqual([
      "third",
      "first",
      "second",
    ]);
    expect((await route("pace", values, { unknownQuota: "skip" })).targets).toHaveLength(1);
    await expect(route("cascade", {}, { unknownQuota: "skip" })).rejects.toThrow(/нет доступных/);
  });

  it("uses routingTelemetry metadata rather than backend name when validating provider:model", async () => {
    const customId = "custom-routed-backend";
    registerAgentBackend(
      {
        id: customId,
        label: "Custom Routed",
        routingTelemetry: true,
        async run() {},
      },
      { asDefault: false },
    );
    try {
      const prepared = await prepareCandidates(
        [{ id: "c1", backend: customId, selection: {} }],
        { message: "hi" },
        {},
      );
      expect(prepared[0]?.error).toBe(`для «${customId}» не указан provider:model`);
    } finally {
      unregisterAgentBackend(customId);
    }
  });
});
