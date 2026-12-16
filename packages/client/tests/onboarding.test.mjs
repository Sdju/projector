import { describe, expect, it } from "vite-plus/test";
import {
  choosePostOnboardingTarget,
  initialAgentSelection,
  isProviderConfigured,
} from "../modules/onboarding/index.ts";
import { baseTabTypes } from "../modules/workspace/lib/virtual-tabs.ts";

describe("onboarding client model", () => {
  it("registers the start singleton tab with ide.workbench.start.open", () => {
    const startTab = baseTabTypes.find((item) => item.id === "start");
    expect(startTab).toBeDefined();
    expect(startTab?.key({})).toBe("start:setup");
    expect(startTab?.command?.id).toBe("ide.workbench.start.open");
  });

  it("pre-selects only detected installed agents on first run, and keeps enabled state on revisit", () => {
    const agents = [
      {
        backend: "codex",
        program: "codex",
        title: "Codex",
        caption: "",
        enabled: true,
        installed: true,
      },
      {
        backend: "kimi",
        program: "kimi",
        title: "Kimi",
        caption: "",
        enabled: true,
        installed: false,
      },
      {
        backend: "opencode",
        program: "opencode",
        title: "OpenCode",
        caption: "",
        enabled: false,
        installed: true,
      },
    ];

    expect(
      initialAgentSelection({
        completed: false,
        needsOnboarding: true,
        agents,
        catalogPlugins: [],
        configuredProviders: 0,
        hasAnySubscription: true,
      }),
    ).toEqual({ codex: true, kimi: false, opencode: false });

    expect(
      initialAgentSelection({
        completed: true,
        needsOnboarding: false,
        agents,
        catalogPlugins: [],
        configuredProviders: 0,
        hasAnySubscription: true,
      }),
    ).toEqual({ codex: true, kimi: true, opencode: false });
  });

  it("chooses the first selected external agent or falls back to Projector", () => {
    const agents = [
      {
        backend: "codex",
        program: "codex",
        title: "Codex",
        caption: "",
        enabled: true,
        installed: true,
      },
      {
        backend: "kimi",
        program: "kimi",
        title: "Kimi",
        caption: "",
        enabled: true,
        installed: false,
      },
    ];

    expect(choosePostOnboardingTarget(["kimi"], agents, true)).toEqual({
      kind: "external",
      backend: "kimi",
      program: "kimi",
    });
    expect(choosePostOnboardingTarget([], agents, true)).toEqual({ kind: "projector" });
  });

  it("recognizes configured providers accurately", () => {
    const base = {
      id: "p1",
      name: "Provider",
      thinkingStyle: "none",
      models: [],
    };
    expect(
      isProviderConfigured({
        ...base,
        kind: "openrouter",
        url: "https://openrouter.ai/api/v1",
        enabled: true,
        hasApiKey: true,
        configured: true,
      }),
    ).toBe(true);
    expect(
      isProviderConfigured({
        ...base,
        kind: "qwencloud",
        url: "",
        enabled: true,
        hasApiKey: true,
        configured: false,
      }),
    ).toBe(false);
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
  });
});
