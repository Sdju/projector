import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  BUILTIN_AUTO_ROUTER_ID,
  normalizeAgentRouter,
} from "../../core/modules/agent-router/index.ts";
import { normalizeAgentRole, snapshotOfRole } from "../../core/modules/agent-role/index.ts";
import {
  analyzeTaskSignals,
  candidateCooldownKey,
  clearRouterCooldowns,
  createAgentRouter,
  deleteAgentRouter,
  markCandidateCooldown,
  readAgentRouter,
  resetBuiltinRouter,
  resolveAgentRoute,
  routerSettings,
  saveAgentRouter,
} from "../modules/agent-routers/index.ts";
import { runProjector } from "../modules/agents/projector/projector-backend.ts";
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

describe("agent router contract & role binding", () => {
  it("validates candidates, rejects empty providerId in provider:model and binds routerId to chat roles", () => {
    expect(
      normalizeAgentRouter({
        id: "router-bad",
        name: "Bad",
        strategy: "smart",
        candidates: [{ id: "c1", backend: "projector", selection: { provider: ":only-model" } }],
      }),
    ).toBeUndefined();

    const valid = normalizeAgentRouter({
      id: "router-review",
      name: "Smart Review",
      strategy: "smart",
      candidates: [
        { id: "fast", backend: "projector", selection: { provider: "qwen:flash" }, tier: "fast" },
        {
          id: "codex",
          backend: "codex",
          selection: { model: "gpt-5" },
          tier: "deep",
          tags: ["review"],
        },
      ],
      rules: [
        {
          id: "r-review",
          when: { patterns: ["ревью", "review"] },
          prefer: { tags: ["review"] },
        },
      ],
    });
    expect(valid?.candidates).toHaveLength(2);
    expect(valid?.rules).toHaveLength(1);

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

    // Service roles cannot bind a routerId.
    expect(
      normalizeAgentRole({
        id: "doctor",
        name: "Доктор",
        kind: "service",
        agent: "projector",
        routerId: "router-review",
        selection: {},
      }),
    ).toBeUndefined();
  });
});

describe("deterministic task heuristics & multi-agent routing", () => {
  afterEach(() => {
    clearRouterCooldowns();
  });

  it("extracts deterministic complexity signals and matches rules without LLM calls", () => {
    const simple = analyzeTaskSignals({ message: "Переведи на английский: привет" });
    expect(simple.complexity).toBe("low");

    const complex = analyzeTaskSignals({
      message:
        "Проведи глубокое ревью архитектуры и найди race condition и проблемы безопасности\n```ts\nconst x = 1;\n```",
      parts: [
        { type: "file", path: "a.ts" },
        { type: "file", path: "b.ts" },
        { type: "file", path: "c.ts" },
      ],
    });
    expect(complex.complexity).toBe("high");
    expect(complex.hasFiles).toBe(true);
    expect(complex.fileCount).toBe(3);
  });

  it("routes across Projector models and external agents based on complexity, rules and cooldowns", async () => {
    const router = normalizeAgentRouter({
      id: "router-multi",
      name: "Multi Agent Router",
      strategy: "smart",
      candidates: [
        { id: "fast", backend: "projector", selection: { provider: "qwen:mini" }, tier: "fast" },
        {
          id: "codex-deep",
          backend: "codex",
          selection: { model: "o3" },
          tier: "deep",
          tags: ["review"],
        },
        { id: "claude-deep", backend: "claude-code", selection: { model: "opus" }, tier: "deep" },
      ],
      rules: [
        {
          id: "prefer-review",
          name: "Ревью",
          when: { patterns: ["ревью"] },
          prefer: { tags: ["review"] },
        },
      ],
    });

    const deps = {
      isBackend: () => true,
      assertRunnable: () => {},
      resolveProvider: async ({ providerId, model }) => resolved(providerId, model),
      usage: async () => usage([]),
      catalog: async () => ({}),
      now: () => now,
    };

    const simpleRoute = await resolveAgentRoute(
      router,
      { message: "Кратко переведи слово hello" },
      deps,
    );
    expect(simpleRoute.decision.chosen.backend).toBe("projector");
    expect(simpleRoute.decision.chosen.candidateId).toBe("fast");

    const reviewRoute = await resolveAgentRoute(
      router,
      { message: "Сделай ревью изменений и проверь архитектуру" },
      deps,
    );
    expect(reviewRoute.decision.chosen.backend).toBe("codex");
    expect(reviewRoute.decision.chosen.candidateId).toBe("codex-deep");
    expect(reviewRoute.decision.signals.matchedRules).toContain("prefer-review");

    // Put codex-deep on cooldown → router automatically picks claude-code next.
    markCandidateCooldown(candidateCooldownKey("codex", { model: "o3" }), {
      cooldownSeconds: 300,
      now,
    });
    const afterCooldown = await resolveAgentRoute(
      router,
      { message: "Сделай ревью изменений и проверь архитектуру" },
      deps,
    );
    expect(afterCooldown.decision.chosen.backend).toBe("claude-code");
    expect(
      afterCooldown.decision.evaluations.find((e) => e.candidateId === "codex-deep")?.eligible,
    ).toBe(false);
  });

  it("supports cheapest strategy and credits/balance fallback when other model quotas exist", async () => {
    const cheapRouter = normalizeAgentRouter({
      id: "router-cheap",
      name: "Cheapest",
      strategy: "cheapest",
      candidates: [
        { id: "expensive", backend: "projector", selection: { provider: "or:big" } },
        { id: "cheap", backend: "projector", selection: { provider: "or:small" } },
      ],
    });

    const cheapPlan = await resolveAgentRoute(
      cheapRouter,
      { message: "Напиши функцию" },
      {
        isBackend: () => true,
        assertRunnable: () => {},
        resolveProvider: async ({ providerId, model }) =>
          resolved(providerId, model, {
            price: model === "big" ? { input: 15, output: 60 } : { input: 0.2, output: 0.6 },
          }),
        catalog: async () => ({}),
        now: () => now,
      },
    );
    expect(cheapPlan.decision.chosen.candidateId).toBe("cheap");

    // Credits fallback works even when `quotas` contains unrelated free-tier entries.
    const quotaRouter = normalizeAgentRouter({
      id: "router-quota",
      name: "Quota",
      strategy: "quota",
      candidates: [
        { id: "low-bal", backend: "projector", selection: { provider: "p1:m" }, minBalance: 5 },
        {
          id: "token-plan",
          backend: "projector",
          selection: { provider: "p2:m" },
          minRemainingPercent: 30,
        },
      ],
    });

    const quotaPlan = await resolveAgentRoute(
      quotaRouter,
      { message: "Задача" },
      {
        isBackend: () => true,
        assertRunnable: () => {},
        resolveProvider: async ({ providerId, model }) => resolved(providerId, model),
        usage: async (id) =>
          id === "p2"
            ? usage(
                [
                  {
                    modelId: "unrelated-free-model",
                    remaining: "0",
                    total: "100",
                    unit: "tok",
                    percent: 0,
                    status: null,
                  },
                ],
                { total: 1000, remaining: 600 },
              )
            : usage([]),
        balance: async (id) =>
          id === "p1"
            ? {
                status: "ready",
                entries: [{ currency: "USD", total: "1.5", granted: "0", toppedUp: "1.5" }],
                available: true,
                checkedAt: now,
                message: null,
              }
            : {
                status: "unavailable",
                entries: [],
                available: null,
                checkedAt: now,
                message: null,
              },
        catalog: async () => ({}),
        now: () => now,
      },
    );
    expect(quotaPlan.decision.chosen.candidateId).toBe("token-plan");
    expect(quotaPlan.decision.evaluations.find((e) => e.candidateId === "low-bal")?.eligible).toBe(
      false,
    );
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
    clearRouterCooldowns();
    clearProviderUsageCache();
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("persists CRUD operations in routers.json", async () => {
    const created = await createAgentRouter({
      name: "Smart Review",
      strategy: "smart",
      candidates: [{ id: "main", backend: "projector", selection: { provider: "one:model" } }],
    });
    expect(created.created?.id).toMatch(/^router-/);
    expect((await readAgentRouter(created.created.id))?.name).toBe("Smart Review");

    const updated = await saveAgentRouter(created.created.id, {
      name: "Updated Review",
      strategy: "priority",
      candidates: [{ id: "main", backend: "projector", selection: { provider: "one:model" } }],
    });
    expect(updated.routers.find((r) => r.id === created.created.id)?.name).toBe("Updated Review");

    const afterDelete = await deleteAgentRouter(created.created.id);
    expect(afterDelete.routers.map((r) => r.id)).toEqual([BUILTIN_AUTO_ROUTER_ID]);
    await expect(deleteAgentRouter(BUILTIN_AUTO_ROUTER_ID)).rejects.toThrow(/нельзя удалить/);
  });

  it("provides built-in auto router out of the box and selects among sorted pre-selected routers", async () => {
    // Built-in `auto` exists before any routers.json is written.
    const initial = await routerSettings();
    expect(initial.routers[0]?.id).toBe(BUILTIN_AUTO_ROUTER_ID);
    expect(initial.routers[0]?.builtin).toBe(true);

    // Create two user routers and put them into `auto` in a specific sorted order.
    const { created: reviewRouter } = await createAgentRouter({
      name: "Review Router",
      strategy: "priority",
      candidates: [{ id: "codex-1", backend: "codex", selection: { model: "o3" }, tier: "deep" }],
    });
    const { created: fastRouter } = await createAgentRouter({
      name: "Fast Router",
      strategy: "priority",
      candidates: [
        {
          id: "qwen-fast",
          backend: "projector",
          selection: { provider: "qwen:flash" },
          tier: "fast",
        },
      ],
    });

    await saveAgentRouter(BUILTIN_AUTO_ROUTER_ID, {
      name: "Авто (встроенный)",
      strategy: "smart",
      autoDiscover: true,
      candidates: [],
      options: [
        {
          id: "opt-review",
          name: "Ревью-роутер",
          enabled: true,
          routerId: reviewRouter.id,
          when: { patterns: ["ревью"] },
        },
        {
          id: "opt-fast",
          name: "Быстрый роутер",
          enabled: true,
          routerId: fastRouter.id,
        },
      ],
    });

    const deps = {
      isBackend: () => true,
      assertRunnable: () => {},
      resolveProvider: async ({ providerId, model }) => resolved(providerId, model),
      usage: async () => usage([]),
      catalog: async () => ({}),
      now: () => now,
    };

    // Task matching "ревью" delegates to reviewRouter (option #1).
    const reviewDecision = await resolveAgentRoute(
      BUILTIN_AUTO_ROUTER_ID,
      { message: "Сделай ревью этого модуля" },
      deps,
    );
    expect(reviewDecision.decision.chosen.delegatedRouterId).toBe(reviewRouter.id);
    expect(reviewDecision.decision.chosen.backend).toBe("codex");
    expect(reviewDecision.decision.chosen.optionId).toBe("opt-review");

    // General task delegates to fastRouter (option #2).
    const generalDecision = await resolveAgentRoute(
      BUILTIN_AUTO_ROUTER_ID,
      { message: "Напиши короткий пример" },
      deps,
    );
    expect(generalDecision.decision.chosen.delegatedRouterId).toBe(fastRouter.id);
    expect(generalDecision.decision.chosen.backend).toBe("projector");

    // If option #1's backend is unavailable, auto falls back to option #2 in sorted order.
    const fallbackDecision = await resolveAgentRoute(
      BUILTIN_AUTO_ROUTER_ID,
      { message: "Сделай ревью этого модуля" },
      { ...deps, isBackend: (id) => id !== "codex" },
    );
    expect(fallbackDecision.decision.chosen.delegatedRouterId).toBe(fastRouter.id);

    // Reordering options changes selection for overlapping conditions.
    await saveAgentRouter(BUILTIN_AUTO_ROUTER_ID, {
      name: "Авто (встроенный)",
      strategy: "smart",
      autoDiscover: true,
      candidates: [],
      options: [
        { id: "opt-fast", name: "Быстрый роутер", enabled: true, routerId: fastRouter.id },
        {
          id: "opt-review",
          name: "Ревью-роутер",
          enabled: true,
          routerId: reviewRouter.id,
          when: { patterns: ["ревью"] },
        },
      ],
    });
    const reorderedDecision = await resolveAgentRoute(
      BUILTIN_AUTO_ROUTER_ID,
      { message: "Сделай ревью этого модуля" },
      deps,
    );
    expect(reorderedDecision.decision.chosen.delegatedRouterId).toBe(fastRouter.id);

    // Reset restores factory built-in options.
    const afterReset = await resetBuiltinRouter(BUILTIN_AUTO_ROUTER_ID);
    const autoAfterReset = afterReset.routers.find((r) => r.id === BUILTIN_AUTO_ROUTER_ID);
    expect(autoAfterReset?.options?.map((o) => o.id)).toEqual([
      "opt-vision",
      "opt-deep",
      "opt-balanced",
      "opt-fast",
    ]);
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
        strategy: "priority",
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
