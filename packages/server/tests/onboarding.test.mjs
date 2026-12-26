import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { os } from "@ai-projector/core/modules/os/index.ts";
import { registerBuiltinAgents } from "../app/agents.ts";
import {
  completeOnboarding,
  getOnboardingState,
  isProviderConfigured,
  resetOnboarding,
} from "../modules/onboarding/index.ts";
import { preferences } from "../modules/preferences/index.ts";
import { saveProviders, useProviderVault } from "../modules/providers/index.ts";
import { createVault } from "../modules/secrets/index.ts";

function fakeKeyring() {
  const items = new Map();
  return {
    available: async () => true,
    get: async (key) => items.get(key.account),
    set: async (key, _label, value) => void items.set(key.account, value),
    delete: async (key) => void items.delete(key.account),
  };
}

let dataHome = "";
let previousXdgDataHome;
let previousOpenAiUrl;
let previousOpenAiKey;

beforeEach(async () => {
  dataHome = await mkdtemp(join(tmpdir(), "projector-onboarding-"));
  previousXdgDataHome = process.env.XDG_DATA_HOME;
  previousOpenAiUrl = process.env.OPENAI_API_URL;
  previousOpenAiKey = process.env.OPENAI_API_KEY;
  process.env.XDG_DATA_HOME = dataHome;
  delete process.env.OPENAI_URL;
  delete process.env.OPENAI_API_URL;
  delete process.env.OPENAI_API_KEY;
  useProviderVault(createVault(fakeKeyring(), () => undefined));
  registerBuiltinAgents();
});

afterEach(async () => {
  if (previousXdgDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previousXdgDataHome;
  if (previousOpenAiUrl === undefined) delete process.env.OPENAI_API_URL;
  else process.env.OPENAI_API_URL = previousOpenAiUrl;
  if (previousOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = previousOpenAiKey;
  if (dataHome) await rm(dataHome, { recursive: true, force: true });
});

describe("onboarding", () => {
  it("reports first-run state with built-in external agents and official agent plugins", async () => {
    const state = await getOnboardingState();
    expect(state.completed).toBe(false);
    expect(state.needsOnboarding).toBe(true);
    expect(state.configuredProviders).toBe(0);
    expect(state.agents.map((item) => item.backend)).toEqual(
      expect.arrayContaining(["codex", "opencode", "kimi", "antigravity"]),
    );
    expect(state.agents.some((item) => item.backend === "projector")).toBe(false);
    expect(state.catalogPlugins.map((item) => item.name)).toEqual(
      expect.arrayContaining(["@ai-projector/claude-code-agent", "@ai-projector/cursor-agent"]),
    );
    expect(state.catalogPlugins.some((item) => item.name === "@ai-projector/example-ui")).toBe(
      false,
    );
  });

  it("checks CLI availability through os.tools.agentEnv (interactive shell PATH)", async () => {
    const fakeEnv = { ...process.env, PATH: "/fake/interactive/bin" };
    const envSpy = vi.spyOn(os.tools, "agentEnv").mockResolvedValueOnce(fakeEnv);
    const existsSpy = vi
      .spyOn(os.tools, "commandExists")
      .mockImplementation((command, env) => env === fakeEnv && command === "kimi");
    try {
      const state = await getOnboardingState();
      expect(envSpy).toHaveBeenCalledTimes(1);
      expect(state.agents.find((item) => item.backend === "kimi")?.installed).toBe(true);
      expect(state.agents.find((item) => item.backend === "opencode")?.installed).toBe(false);
    } finally {
      existsSpy.mockRestore();
      envSpy.mockRestore();
    }
  });

  it("refuses to complete when no external agent or Projector provider is active", async () => {
    await expect(completeOnboarding({ enabledBackends: [] })).rejects.toThrow(
      "Активируйте хотя бы одного агента или настройте провайдер для Projector",
    );
    const prefs = await preferences();
    expect(prefs.onboardingCompleted).toBe(false);
  });

  it("activates only selected external agents and disables all unselected ones", async () => {
    const next = await completeOnboarding({ enabledBackends: ["codex"] });
    expect(next.completed).toBe(true);
    expect(next.needsOnboarding).toBe(false);
    expect(next.agents.find((item) => item.backend === "codex")?.enabled).toBe(true);
    expect(next.agents.find((item) => item.backend === "opencode")?.enabled).toBe(false);
    expect(next.agents.find((item) => item.backend === "kimi")?.enabled).toBe(false);
    expect(next.agents.find((item) => item.backend === "antigravity")?.enabled).toBe(false);

    const prefs = await preferences();
    expect(prefs.onboardingCompleted).toBe(true);
    expect(prefs.disabledAgents).toEqual(
      expect.arrayContaining(["opencode", "kimi", "antigravity"]),
    );
    expect(prefs.disabledAgents).not.toContain("codex");
  });

  it("allows completing with zero external agents once a Projector provider is configured", async () => {
    await saveProviders({
      activeProviderId: "deepseek-1",
      providers: [
        {
          id: "deepseek-1",
          name: "DeepSeek",
          kind: "deepseek",
          url: "https://api.deepseek.com",
          enabled: true,
          model: "deepseek-chat",
          apiKey: "sk-test-key",
        },
      ],
    });

    const next = await completeOnboarding({ enabledBackends: [] });
    expect(next.completed).toBe(true);
    expect(next.configuredProviders).toBe(1);
    expect(next.agents.every((item) => !item.enabled)).toBe(true);
  });

  it("allows skipping without disabling agents and supports resetting", async () => {
    const skipped = await completeOnboarding({ skip: true });
    expect(skipped.completed).toBe(true);
    expect(skipped.needsOnboarding).toBe(false);
    expect(skipped.agents.every((item) => item.enabled)).toBe(true);

    const fastCheck = await getOnboardingState({ checkOnly: true });
    expect(fastCheck.completed).toBe(true);
    expect(fastCheck.needsOnboarding).toBe(false);

    const reset = await resetOnboarding();
    expect(reset.completed).toBe(false);
    expect(reset.needsOnboarding).toBe(true);
  });

  it("evaluates provider configuration rules for key, local, and OAuth kinds", () => {
    const base = {
      id: "p1",
      name: "Test",
      thinkingStyle: "none",
      models: [],
    };
    expect(
      isProviderConfigured({
        ...base,
        kind: "deepseek",
        url: "https://api.deepseek.com",
        enabled: true,
        hasApiKey: false,
        configured: false,
      }),
    ).toBe(false);
    expect(
      isProviderConfigured({
        ...base,
        kind: "deepseek",
        url: "https://api.deepseek.com",
        enabled: true,
        hasApiKey: true,
        configured: true,
      }),
    ).toBe(true);
    expect(
      isProviderConfigured({
        ...base,
        kind: "local",
        url: "http://localhost:11434/v1",
        enabled: true,
        hasApiKey: false,
        configured: true,
      }),
    ).toBe(true);
    expect(
      isProviderConfigured({
        ...base,
        kind: "chatgpt",
        url: "https://chatgpt.com/backend-api/codex",
        enabled: true,
        hasApiKey: false,
        account: "user@example.com",
        configured: true,
      }),
    ).toBe(true);
    expect(
      isProviderConfigured({
        ...base,
        kind: "chatgpt",
        url: "https://chatgpt.com/backend-api/codex",
        enabled: false,
        hasApiKey: false,
        account: "user@example.com",
        configured: false,
      }),
    ).toBe(false);
  });
});
