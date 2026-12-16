import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { registerBuiltinDecisionAdapters } from "../app/decision-adapters.ts";
import {
  clearDecisionCache,
  decide,
  listDecisionModels,
  registerDecisionAdapter,
} from "../modules/decisions/index.ts";
import { openRouterDecisionsUrl } from "../modules/decision-adapters/openrouter/index.ts";
import { saveProviders, useProviderVault } from "../modules/providers/index.ts";
import { createVault } from "../modules/secrets/index.ts";
import { closeSpendStore } from "../modules/spend/index.ts";
import { createWorkflowContext } from "../modules/workflows/context.ts";

registerBuiltinDecisionAdapters();

const previousFetch = globalThis.fetch;
const previousXdg = process.env.XDG_DATA_HOME;

const urlOf = (url) => {
  if (typeof url === "string") return url;
  return url instanceof URL ? url.href : url.url;
};

let tempDir;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "projector-decisions-"));
  process.env.XDG_DATA_HOME = tempDir;
  const items = new Map();
  useProviderVault(
    createVault(
      {
        available: async () => true,
        get: async (key) => items.get(key.account),
        set: async (key, _label, value) => void items.set(key.account, value),
        delete: async (key) => void items.delete(key.account),
      },
      () => undefined,
    ),
  );
});

afterAll(async () => {
  closeSpendStore();
  globalThis.fetch = previousFetch;
  if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previousXdg;
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  clearDecisionCache();
  await saveProviders({
    activeProviderId: "or",
    providers: [
      {
        id: "or",
        name: "OpenRouter",
        kind: "openrouter",
        url: "https://openrouter.ai/api/v1",
        apiKey: "sk-or-test",
        enabled: true,
        models: [{ id: "typesafe/jev-latest", alias: "jev" }],
      },
    ],
  });
});

afterEach(() => {
  globalThis.fetch = previousFetch;
});

describe("OpenRouter decisions adapter", () => {
  test("resolves /api/alpha/decisions from OpenRouter provider URLs", () => {
    expect(openRouterDecisionsUrl("https://openrouter.ai/api/v1")).toBe(
      "https://openrouter.ai/api/alpha/decisions",
    );
    expect(openRouterDecisionsUrl("https://openrouter.ai")).toBe(
      "https://openrouter.ai/api/alpha/decisions",
    );
    expect(openRouterDecisionsUrl("https://openrouter.ai/api/alpha")).toBe(
      "https://openrouter.ai/api/alpha/decisions",
    );
    expect(openRouterDecisionsUrl("https://proxy.example/custom")).toBe(
      "https://proxy.example/custom/decisions",
    );
  });

  test("evaluates predicate, choice, score and images over OpenRouter System One wire", async () => {
    const requests = [];
    globalThis.fetch = async (url, options) => {
      requests.push({ url: urlOf(url), body: JSON.parse(options.body), headers: options.headers });
      return Response.json({
        model: "cloudflare/clef-flash",
        answers: {
          safe: { type: "noul", noul: 0.92 },
          route: {
            type: "choice",
            choice: "review",
            probabilities: { fast: 0.1, review: 0.85, human: 0.05 },
            confidence: 0.88,
          },
          risk: {
            type: "score",
            score: 1.2,
            probabilities: { 0: 0.1, 1: 0.7, 2: 0.2 },
            confidence: 0.79,
          },
          missing: { type: "refusal", reason: "insufficient context" },
        },
        usage: { input_tokens: 140, output_tokens: 0, cost: 0.00021 },
      });
    };

    const result = await decide({
      scope: "test:triage",
      model: "cloudflare/clef-flash",
      state: { diff: "+console.log(1)", files: ["a.ts"] },
      images: [{ data: "AAAA", mime: "image/png", detail: "low" }],
      questions: {
        safe: {
          type: "predicate",
          instructions: "Is this change safe?",
          criteria: { true: "Harmless", false: "Risky" },
        },
        route: {
          type: "choice",
          instructions: "Pick the next route",
          choices: { fast: "Skip review", review: "Run reviewer", human: "Ask user" },
        },
        risk: {
          type: "score",
          instructions: "Risk level",
          levels: ["safe", "low", "high"],
        },
        missing: {
          type: "predicate",
          instructions: "Can we infer production traffic?",
        },
      },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://openrouter.ai/api/alpha/decisions");
    expect(requests[0].headers.Authorization).toBe("Bearer sk-or-test");
    expect(requests[0].body.model).toBe("cloudflare/clef-flash");
    expect(requests[0].body.questions.safe).toEqual({
      type: "noul",
      instructions: "Is this change safe?",
      criteria: { true: "Harmless", false: "Risky" },
    });
    expect(requests[0].body.questions.route.criteria).toEqual({
      fast: "Skip review",
      review: "Run reviewer",
      human: "Ask user",
    });
    expect(requests[0].body.state.__projector_decision_images).toEqual([
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA", detail: "low" } },
    ]);

    expect(result.native).toBe(true);
    expect(result.provider).toBe("or");
    expect(result.model).toBe("cloudflare/clef-flash");
    expect(result.cachedQuestions).toBe(0);
    expect(result.answers.safe).toEqual({ type: "predicate", probability: 0.92 });
    expect(result.answers.route).toMatchObject({
      type: "choice",
      choice: "review",
      confidence: 0.88,
    });
    expect(result.answers.risk).toMatchObject({ type: "score", score: 1.2, confidence: 0.79 });
    expect(result.answers.missing).toEqual({ type: "refused", reason: "insufficient context" });
    expect(result.usage).toEqual({
      inputTokens: 140,
      outputTokens: 0,
      totalTokens: 140,
      costUsd: 0.00021,
    });
  });

  test("caches answered questions individually and sends only uncached ones", async () => {
    const sentQuestionKeys = [];
    globalThis.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      sentQuestionKeys.push(Object.keys(body.questions));
      const answers = {};
      for (const id of Object.keys(body.questions)) {
        answers[id] = { type: "noul", noul: 0.8 };
      }
      return Response.json({
        model: body.model,
        answers,
        usage: { input_tokens: 50, cost: 0.0001 },
      });
    };

    const state = "same state";
    const first = await decide({
      state,
      questions: {
        q1: { type: "predicate", instructions: "Question 1" },
        q2: { type: "predicate", instructions: "Question 2" },
      },
    });
    expect(first.cachedQuestions).toBe(0);
    expect(sentQuestionKeys).toEqual([["q1", "q2"]]);

    const second = await decide({
      state,
      questions: {
        q1: { type: "predicate", instructions: "Question 1" },
        q2: { type: "predicate", instructions: "Question 2" },
        q3: { type: "predicate", instructions: "Question 3" },
      },
    });
    expect(second.cachedQuestions).toBe(2);
    expect(sentQuestionKeys).toEqual([["q1", "q2"], ["q3"]]);
  });

  test("chunks large question batches according to adapter maxQuestions", async () => {
    const chunkSizes = [];
    const unregister = registerDecisionAdapter({
      kind: "custom",
      defaultModel: "mock-jev",
      capabilities: () => ({ native: true, maxQuestions: 2 }),
      async evaluate(_ctx, req) {
        const ids = Object.keys(req.questions);
        chunkSizes.push(ids.length);
        const answers = Object.fromEntries(
          ids.map((id) => [id, { type: "predicate", probability: 0.75 }]),
        );
        return { model: "mock-jev", answers, usage: { inputTokens: 10, costUsd: 0.001 } };
      },
    });

    try {
      await saveProviders({
        activeProviderId: "local-dec",
        providers: [
          {
            id: "local-dec",
            name: "Local Decision",
            kind: "custom",
            url: "http://127.0.0.1:9999",
            enabled: true,
            models: [{ id: "mock-jev", alias: "mock-jev" }],
          },
        ],
      });

      const res = await decide({
        provider: "local-dec",
        state: "hello",
        cache: false,
        questions: {
          a: { type: "predicate", instructions: "A" },
          b: { type: "predicate", instructions: "B" },
          c: { type: "predicate", instructions: "C" },
          d: { type: "predicate", instructions: "D" },
          e: { type: "predicate", instructions: "E" },
        },
      });
      expect(chunkSizes.sort()).toEqual([1, 2, 2]);
      expect(Object.keys(res.answers).sort()).toEqual(["a", "b", "c", "d", "e"]);
      expect(res.usage.inputTokens).toBe(30);
    } finally {
      unregister();
    }
  });

  test("rejects requireNative when no decision-capable provider is configured", async () => {
    await saveProviders({
      activeProviderId: "ds",
      providers: [
        {
          id: "ds",
          name: "DeepSeek",
          kind: "deepseek",
          url: "https://api.deepseek.com/v1",
          apiKey: "sk-ds",
          enabled: true,
          models: [{ id: "deepseek-chat", alias: "deepseek-chat" }],
        },
      ],
    });

    await expect(
      decide({
        state: "test",
        requireNative: true,
        questions: { ok: { type: "predicate", instructions: "Ok?" } },
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  test("lists OpenRouter decision models including known Jev/Clef entries", async () => {
    globalThis.fetch = async () =>
      Response.json({
        data: [
          {
            id: "typesafe/jev-1.14",
            name: "TypeSafe Jev 1.14",
            architecture: { output_modalities: ["decisions"] },
          },
        ],
      });
    const models = await listDecisionModels("or");
    expect(models.map((m) => m.id)).toContain("typesafe/jev-latest");
    expect(models.map((m) => m.id)).toContain("cloudflare/clef");
    expect(models.map((m) => m.id)).toContain("typesafe/jev-1.14");
  });

  test("integrates with WorkflowContext via ctx.decide and records a decision step", async () => {
    globalThis.fetch = async () =>
      Response.json({
        model: "typesafe/jev-latest",
        answers: {
          ship: { type: "noul", noul: 0.95 },
        },
        usage: { input_tokens: 42, cost: 0.00005 },
      });

    const steps = new Map();
    const ctx = createWorkflowContext({
      runId: "run-1",
      workflowId: "user/release-gate",
      signal: AbortSignal.timeout(5000),
      checkpoints: new Map(),
      onStepStart(step) {
        steps.set(step.id, { ...step });
      },
      onStepUpdate(stepId, patch) {
        steps.set(stepId, { ...steps.get(stepId), ...patch });
      },
      async onAsk() {
        return "";
      },
      async onRunSubWorkflow() {
        throw new Error("unused");
      },
    });

    const decision = await ctx.decide({
      id: "release-gate",
      state: { testsPassed: true },
      questions: {
        ship: { type: "predicate", instructions: "Ready to release?" },
      },
    });

    expect(decision.native).toBe(true);
    expect(decision.answers.ship).toEqual({ type: "predicate", probability: 0.95 });
    const record = steps.get("release-gate");
    expect(record).toMatchObject({
      id: "release-gate",
      kind: "decision",
      status: "done",
      usage: { inputTokens: 42, costUsd: 0.00005, provider: "or", model: "typesafe/jev-latest" },
    });
  });
});
