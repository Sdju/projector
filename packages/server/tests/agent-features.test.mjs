import { settingsFile } from "../modules/settings-store/index.ts";
import "../../../tests/helpers/builtins.mjs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { registerBuiltinAgentFeatures } from "../app/features.ts";
import { registerBuiltinWidgetDefinitions } from "../app/widgets.ts";
import {
  enabledFeatureText,
  enabledFeatures,
  FEATURE_PROMPT_END,
  featureEnabled,
  featurePrompt,
  featureSettings,
  sessionTitleWithoutInjected,
  setFeatureAgent,
  splitFeaturePrompt,
} from "../modules/agent-features/index.ts";
import {
  readChatFeatures,
  registerAgentBackend,
  unregisterAgentBackend,
  writeAgentHistory,
} from "../modules/agent/index.ts";
import { promptWithHistory } from "../modules/agent/agent-host.ts";
import { claudeSystemPrompt } from "../../../plugins/claude-code/src/claude-code-backend.ts";
import { loadPluginAnswer } from "../app/plugin-runner.ts";
import { buildSystemPrompt } from "../modules/agents/projector/modules/context/prompts.ts";

registerBuiltinWidgetDefinitions();
registerBuiltinAgentFeatures();

let previous;
beforeEach(async () => {
  previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = await mkdtemp(join(tmpdir(), "projector-features-"));
});
afterEach(() => {
  if (previous === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previous;
});

const agentOf = (settings, agent) =>
  settings.features
    .find((feature) => feature.id === "widgets")
    .agents.find((item) => item.id === agent);

describe("agent features", () => {
  it("starts with the widgets on for Projector only", async () => {
    const settings = await featureSettings();
    const widgets = settings.features.find((feature) => feature.id === "widgets");
    expect(widgets.title).toBe("Виджеты в ответах");
    expect(widgets.agents.map((agent) => agent.id)).toEqual([
      "projector",
      "codex",
      "opencode",
      "kimi",
      "antigravity",
    ]);
    expect(agentOf(settings, "projector").enabled).toBe(true);
    expect(agentOf(settings, "codex").enabled).toBe(false);
    expect(settings.file).toBe(settingsFile());
  });

  it("keeps the IDE MCP off until the user asks for it", async () => {
    const settings = await featureSettings();
    const ide = settings.features.find((feature) => feature.id === "ide");
    expect(ide.title).toBe("Команды IDE через MCP");
    expect(ide.agents.every((agent) => agent.enabled === false)).toBe(true);
    expect(await featureEnabled("codex", "ide")).toBe(false);
    expect(await featurePrompt("codex")).toBe("");

    await setFeatureAgent("ide", "codex", true);
    expect(await featureEnabled("codex", "ide")).toBe(true);
    expect(await enabledFeatures("codex")).toContain("ide");
    expect(await featurePrompt("codex")).toContain("projector-ide");
    expect(await featurePrompt("codex", ["ide"])).toContain("execute_command");
    // The chat's own choice can leave it out again.
    expect(await featurePrompt("codex", [])).toBe("");
  });

  it("offers shared Projector skills and MCP to third-party agents only", async () => {
    const settings = await featureSettings();
    const shared = settings.features.find((feature) => feature.id === "shared");
    expect(shared.title).toBe("Навыки и MCP Projector");
    const projector = shared.agents.find((agent) => agent.id === "projector");
    expect(projector).toMatchObject({ enabled: false, readonly: true });
    expect(projector.disabledReason).toContain("сторонним");
    expect(shared.agents.find((agent) => agent.id === "codex").enabled).toBe(false);

    expect(await featureEnabled("codex", "shared")).toBe(false);
    expect(await featureEnabled("projector", "shared")).toBe(false);
    expect(await featurePrompt("projector", ["shared"])).toBe("");
    expect(await featurePrompt("codex", ["shared"])).toContain("Общие ресурсы Projector");
    await expect(setFeatureAgent("shared", "projector", true)).rejects.toThrow("сторонним");

    const stored = await setFeatureAgent("shared", "codex", true);
    expect(stored.features.find((feature) => feature.id === "shared").agents).toContainEqual(
      expect.objectContaining({ id: "codex", enabled: true }),
    );
  });

  it("switches a feature for one agent and writes the choice", async () => {
    const settings = await setFeatureAgent("widgets", "codex", true);
    expect(agentOf(settings, "codex").enabled).toBe(true);
    expect(agentOf(settings, "projector").enabled).toBe(true);
    const stored = JSON.parse(await readFile(settingsFile(), "utf8"));
    expect(stored.agentFeatures.features.widgets).toEqual(["projector", "codex"]);

    const prompt = await featurePrompt("codex");
    expect(prompt).toContain("[Projector]");
    expect(prompt).toContain("Виджеты в ответах");
    expect(await featurePrompt("cursor")).toBe("");

    const off = await setFeatureAgent("widgets", "codex", false);
    expect(agentOf(off, "codex").enabled).toBe(false);
    expect(await featurePrompt("codex")).toBe("");
  });

  it("marks where the injected abilities end so the user's message stays clean", async () => {
    await setFeatureAgent("widgets", "codex", true);
    const prompt = await featurePrompt("codex");
    expect(prompt).toContain(FEATURE_PROMPT_END);
    const sent = promptWithHistory("почини guard", [], prompt);
    const split = splitFeaturePrompt(sent);
    expect(split.text).toBe("почини guard");
    expect(split.injected).toContain("[Projector]");
    expect(split.injected).not.toContain(FEATURE_PROMPT_END);
    // A resumed session's replayed transcript is not part of the user's message either.
    const resumed = promptWithHistory("новое", [{ role: "user", content: "старое" }], prompt);
    expect(splitFeaturePrompt(resumed)).toMatchObject({ text: "новое" });
    // A session from before the marker is split by the same prefix, without touching the text.
    const legacy = prompt.replace(FEATURE_PROMPT_END, "").trim();
    expect(splitFeaturePrompt(`${legacy}\n\nпочини guard`, legacy)).toEqual({
      text: "почини guard",
      injected: legacy,
    });
    expect(splitFeaturePrompt("просто вопрос")).toEqual({ text: "просто вопрос" });
  });

  it("names a session by the user's words, not by the injected abilities", async () => {
    await setFeatureAgent("widgets", "codex", true);
    const prompt = await featurePrompt("codex");
    const sent = promptWithHistory("почини guard", [], prompt);
    expect(sessionTitleWithoutInjected(sent)).toBe("почини guard");
    const legacy = prompt.replace(FEATURE_PROMPT_END, "").trim();
    expect(sessionTitleWithoutInjected(`${legacy}\n\nпочини guard`, legacy)).toBe("почини guard");
    // A title the agent wrote itself is left as it is.
    expect(sessionTitleWithoutInjected("Починить guard")).toBe("Починить guard");
    // An old injected prompt that no longer matches the current abilities still ends with the message.
    expect(
      sessionTitleWithoutInjected(
        "[Projector] Старые возможности.\n\nраздел виджетов\n\nпочини guard",
      ),
    ).toBe("почини guard");
    // A truncated injected prompt has no user text to show: the caller keeps the original.
    expect(sessionTitleWithoutInjected("[Projector] В этом чате включены")).toBe(
      "[Projector] В этом чате включены",
    );
  });

  it("removes the widget section from the Projector prompt when switched off", async () => {
    expect(buildSystemPrompt(await enabledFeatureText("projector"))).toContain(
      "Интерактивные блоки:",
    );
    await setFeatureAgent("widgets", "projector", false);
    expect(await enabledFeatureText("projector")).toBe("");
    expect(buildSystemPrompt(await enabledFeatureText("projector"))).not.toContain(
      "Интерактивные блоки",
    );
  });

  it("rejects an unknown feature or agent and survives a broken file", async () => {
    await expect(setFeatureAgent("nope", "codex", true)).rejects.toThrow("Неизвестная");
    await expect(setFeatureAgent("widgets", "nope", true)).rejects.toThrow("Неизвестный агент");

    await mkdir(join(process.env.XDG_DATA_HOME, "projector", "agent"), { recursive: true });
    await writeFile(settingsFile(), "{ broken", "utf8");
    const settings = await featureSettings();
    expect(agentOf(settings, "projector").enabled).toBe(true);
  });

  it("honours the chat's own feature choice over the defaults", async () => {
    await setFeatureAgent("widgets", "codex", true);
    // The chat chose no features: its choice wins even though the default is on.
    expect(await featurePrompt("codex", [])).toBe("");
    expect(await featurePrompt("projector", [])).toBe("");
    // An unknown id adds nothing: only registered features are rendered.
    expect(await enabledFeatureText("projector", ["unknown"])).toBe("");
  });

  it("carries the chat's feature choice in the saved history", async () => {
    await writeAgentHistory("chat-features", [], undefined, ["widgets"]);
    expect(readChatFeatures("chat-features")).toEqual(["widgets"]);
    await writeAgentHistory("chat-features", [], undefined, []);
    expect(readChatFeatures("chat-features")).toEqual([]);
    await writeAgentHistory("chat-features", [], undefined, null);
    expect(readChatFeatures("chat-features")).toBeUndefined();
    // A write without the field keeps the saved choice for older clients.
    await writeAgentHistory("chat-features", [], undefined, ["widgets"]);
    await writeAgentHistory("chat-features", []);
    expect(readChatFeatures("chat-features")).toEqual(["widgets"]);
  });

  it("passes the chat's feature choice to the agent request", async () => {
    const { requestFrom } = await import("../modules/agent/index.ts");
    expect(
      (await requestFrom({ message: "привет", features: ["widgets"] })).request.features,
    ).toEqual(["widgets"]);
    expect((await requestFrom({ message: "привет", features: [] })).request.features).toEqual([]);
    expect((await requestFrom({ message: "привет" })).request.features).toBeUndefined();
  });

  it("puts the feature text before the new message but after the replayed history", () => {
    const text = promptWithHistory("Новое", [{ role: "user", content: "Старое" }], "КОНТЕКСТ");
    expect(text.indexOf("Старое")).toBeLessThan(text.indexOf("КОНТЕКСТ"));
    expect(text.indexOf("КОНТЕКСТ")).toBeLessThan(text.indexOf("Новое сообщение"));
    expect(promptWithHistory("Новое", [], "КОНТЕКСТ")).toBe("КОНТЕКСТ\n\nНовое");
  });

  it("registers the features in a plugin runner process", async () => {
    // The runner is a composition of its own: without these registrations the catalog is empty
    // there, and a saved toggle silently adds nothing to the prompt.
    const directory = await mkdtemp(join(tmpdir(), "projector-plugin-runner-"));
    const entry = join(directory, "plugin.cjs");
    await writeFile(
      entry,
      `exports.createAgents = () => [
        { id: "claude-code", label: "Claude Code", run: async () => {} },
      ];`,
      "utf8",
    );
    await loadPluginAnswer(entry, "test", "claude-code");
    await setFeatureAgent("widgets", "claude-code", true);
    expect(await featurePrompt("claude-code")).toContain("Bars —");
  });

  it("keeps the Claude Code prompt fresh so a toggle applies in a continued session", async () => {
    const api = {
      features: { prompt: (id, features) => featurePrompt(id, features) },
    };
    const off = await claudeSystemPrompt(api);
    expect(off).toMatchObject({ type: "preset", preset: "claude_code", snapshot: false });
    expect(off.append).toBeUndefined();

    await setFeatureAgent("widgets", "claude-code", true);
    const on = await claudeSystemPrompt(api);
    expect(on.snapshot).toBe(false);

    // The chat's own choice wins over the default in both directions.
    expect((await claudeSystemPrompt(api, [])).append).toBeUndefined();
  });

  it("the system prompt names the feature section only when the feature is on", () => {
    expect(buildSystemPrompt("Правило")).toContain("Интерактивные блоки:\nПравило");
    expect(buildSystemPrompt("")).not.toContain("Интерактивные блоки");
  });

  it("enables widgets by default for a plugin agent even after another agent was toggled", async () => {
    await setFeatureAgent("widgets", "codex", true);
    const id = "plugin-widgets-default";
    registerAgentBackend({
      id,
      label: "Plugin Widgets",
      defaultFeatures: ["widgets"],
      run: async () => {},
    });
    try {
      registerBuiltinAgentFeatures();
      const settings = await featureSettings();
      expect(agentOf(settings, id).enabled).toBe(true);
      expect(agentOf(settings, "codex").enabled).toBe(true);

      const off = await setFeatureAgent("widgets", id, false);
      expect(agentOf(off, id).enabled).toBe(false);
      registerBuiltinAgentFeatures();
      expect(agentOf(await featureSettings(), id).enabled).toBe(false);
    } finally {
      unregisterAgentBackend(id);
      registerBuiltinAgentFeatures();
    }
  });

  it("does not enable ide by default when a plugin agent asks for it", async () => {
    const id = "plugin-ide-default";
    registerAgentBackend({
      id,
      label: "Plugin IDE",
      defaultFeatures: ["ide"],
      run: async () => {},
    });
    try {
      registerBuiltinAgentFeatures();
      const ide = (await featureSettings()).features.find((feature) => feature.id === "ide");
      expect(ide.agents.find((agent) => agent.id === id).enabled).toBe(false);
    } finally {
      unregisterAgentBackend(id);
      registerBuiltinAgentFeatures();
    }
  });

  it("marks prompt-injected features as readonly disabled for nativePromptOnly agents", async () => {
    const id = "thin-client-agent";
    registerAgentBackend({
      id,
      label: "Thin Client",
      nativePromptOnly: true,
      defaultFeatures: ["widgets"],
      run: async () => {},
    });
    try {
      registerBuiltinAgentFeatures();
      const settings = await featureSettings();
      const widgetsAgent = agentOf(settings, id);
      expect(widgetsAgent).toMatchObject({
        id,
        enabled: false,
        readonly: true,
      });
      expect(widgetsAgent.disabledReason).toContain("тонкого клиента");
      expect(await enabledFeatures(id, ["widgets", "ide"])).toEqual(["ide"]);
      await expect(setFeatureAgent("widgets", id, true)).rejects.toThrow("тонкого клиента");

      const ideAgent = settings.features
        .find((feature) => feature.id === "ide")
        .agents.find((agent) => agent.id === id);
      expect(ideAgent.readonly).toBeUndefined();
      const toggledIde = await setFeatureAgent("ide", id, true);
      expect(
        toggledIde.features
          .find((feature) => feature.id === "ide")
          .agents.find((agent) => agent.id === id).enabled,
      ).toBe(true);
    } finally {
      unregisterAgentBackend(id);
      registerBuiltinAgentFeatures();
    }
  });
});
