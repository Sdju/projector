import { afterEach, describe, expect, test } from "vite-plus/test";
import { createApi } from "../modules/plugin-runtime/api.ts";
import { createScope } from "../modules/plugin-runtime/scope.ts";
import {
  clearChatMessageHooks,
  getMountedChatMessages,
  notifyChatMessageMount,
  notifyChatMessageUnmount,
  notifyChatMessageUpdate,
  runtimeOverlays,
} from "../modules/plugin-runtime/index.ts";

const plugin = {
  id: "@projector-tests/overlay-plugin",
  packageName: "@projector-tests/overlay-plugin",
  version: "1.0.0",
  status: "enabled",
  enabled: true,
  trusted: true,
  hash: "a".repeat(64),
  languages: [],
  panels: [],
  tabs: [],
  agents: [],
  diagnostics: [],
};

afterEach(() => {
  clearChatMessageHooks();
  runtimeOverlays.value = [];
});

describe("browser plugin api.has, api.chat and api.overlays", () => {
  test("api.has reports supported additive host features and rejects unknown ones", () => {
    const scope = createScope();
    const api = createApi(plugin, scope);

    expect(api.has("notify")).toBe(true);
    expect(api.has("settings")).toBe(true);
    expect(api.has("storage")).toBe(true);
    expect(api.has("http")).toBe(true);
    expect(api.has("chat.hooks")).toBe(true);
    expect(api.has("chat.data-attrs")).toBe(true);
    expect(api.has("overlays.shell")).toBe(true);
    expect(api.has("nonexistent.feature")).toBe(false);

    expect(() => api.notify("  ")).toThrow(/текст/);
    expect(() => api.notify("test", "unknown")).toThrow(/тип/);
    scope.dispose();
    expect(() => api.notify("test")).toThrow(/выключен/);
  });

  test("api.chat delivers already-mounted messages, live updates, unmounts and cleans up on scope dispose", () => {
    const el1 = { tagName: "ARTICLE" };
    const el2 = { tagName: "ARTICLE" };
    notifyChatMessageMount({
      turnId: "t1",
      role: "assistant",
      at: 100,
      text: "hello",
      streaming: true,
      projectId: "proj-1",
      element: el1,
    });

    const scope = createScope();
    const api = createApi(plugin, scope);
    const events = [];

    api.chat.onMessageMount((snap) => events.push(["mount", snap.turnId, snap.text]));
    api.chat.onMessageUpdate((snap) =>
      events.push(["update", snap.turnId, snap.text, snap.streaming]),
    );
    api.chat.onMessageUnmount((turnId) => events.push(["unmount", turnId]));

    // Subscribing replays already-mounted messages.
    expect(events).toEqual([["mount", "t1", "hello"]]);
    expect(api.chat.getMessages()).toHaveLength(1);

    notifyChatMessageUpdate({
      turnId: "t1",
      role: "assistant",
      at: 100,
      text: "hello world",
      streaming: false,
      projectId: "proj-1",
      element: el1,
    });
    notifyChatMessageMount({
      turnId: "t2",
      role: "user",
      at: 200,
      text: "next",
      streaming: false,
      projectId: "proj-1",
      element: el2,
    });
    notifyChatMessageUnmount("t1", el1);

    expect(events).toEqual([
      ["mount", "t1", "hello"],
      ["update", "t1", "hello world", false],
      ["mount", "t2", "next"],
      ["unmount", "t1"],
    ]);
    expect(getMountedChatMessages().map((item) => item.turnId)).toEqual(["t2"]);

    // Disposing plugin scope unsubscribes all chat listeners.
    scope.dispose();
    notifyChatMessageUnmount("t2", el2);
    expect(events).toHaveLength(4);
  });

  test("api.overlays registers overlays, rejects duplicates and removes them on scope dispose", () => {
    const scope = createScope();
    const api = createApi(plugin, scope);

    const mountFn = () => () => {};
    api.overlays.register({ id: "glossary-tip", mount: mountFn });

    expect(runtimeOverlays.value).toHaveLength(1);
    expect(runtimeOverlays.value[0]).toMatchObject({
      packageName: plugin.id,
      id: "glossary-tip",
    });

    expect(() => api.overlays.register({ id: "glossary-tip", mount: mountFn })).toThrow(
      /уже зарегистрирован/,
    );

    scope.dispose();
    expect(runtimeOverlays.value).toHaveLength(0);
  });
});
