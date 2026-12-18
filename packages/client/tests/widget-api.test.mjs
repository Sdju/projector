import { createRenderer, defineComponent, h, nextTick, ref, ssrContextKey } from "vue";
import { expect, onTestFinished, test } from "vite-plus/test";
import { createCommandService } from "../../core/modules/ide/index.ts";
import {
  pluginCommandPrefix,
  pluginHttpUrl,
  projectPluginId,
} from "../../core/modules/plugins/index.ts";
import { commandHostKey } from "../modules/ui/commands/commands.ts";
import {
  provideWidgetChat,
  useWidgetApi,
  widgetProjectKey,
  widgetReplyKey,
} from "../modules/widget-runtime/index.ts";
import { createProjectWidget } from "../modules/widget-runtime/project-widget.ts";

function createTestRenderer() {
  return createRenderer({
    createComment: (text) => ({ type: "comment", text }),
    createText: (text) => ({ type: "text", text }),
    createElement: (tag) => ({ type: "element", tag, children: [], text: "" }),
    insert(child, parent) {
      if (parent && Array.isArray(parent.children)) parent.children.push(child);
    },
    remove() {},
    setText(node, text) {
      node.text = text;
    },
    setElementText(node, text) {
      node.text = text;
    },
    patchProp() {},
    parentNode: () => null,
    nextSibling: () => null,
  });
}

function createCommandHost(sdk) {
  return {
    revision: ref(0),
    createScope: sdk.createScope,
    describeCommand: sdk.describeCommand,
    executeCommand: sdk.executeCommand,
    reportError() {},
  };
}

test("useWidgetApi executes commands in editor/workbench scopes without hijacking active scope", async () => {
  const sdk = createCommandService();
  const executed = [];
  const replies = [];
  const scopedPlugin = projectPluginId("proj-1", "@project/corpus");

  const editor = sdk.createScope("editor:proj-1", () => ({
    surface: "editor",
    projectId: "proj-1",
  }));
  editor.activate();
  editor.registerCommand({
    id: `${pluginCommandPrefix(scopedPlugin)}tag-card`,
    title: "Tag card",
    run: (args, ctx) => {
      executed.push({
        scope: "editor:proj-1",
        command: "tag-card",
        args,
        aborted: ctx?.signal?.aborted,
      });
      return { ok: true, id: args.id };
    },
  });
  editor.registerCommand({
    id: "ide.editor.path.open",
    title: "Open file",
    run: (args) => {
      executed.push({ scope: "editor:proj-1", command: "ide.editor.path.open", args });
      return { opened: args.path };
    },
  });

  const workbench = sdk.createScope("workbench", () => ({ surface: "workbench" }));
  workbench.registerCommand({
    id: "ide.workbench.zen.toggle",
    title: "Toggle zen",
    run: () => {
      executed.push({ scope: "workbench", command: "ide.workbench.zen.toggle" });
      return { zen: true };
    },
  });

  let api;
  const Child = defineComponent({
    setup() {
      api = useWidgetApi();
      return () => h("div", api.projectId);
    },
  });
  const Root = defineComponent({
    setup() {
      provideWidgetChat({ chatId: "chat-7", agentId: "projector", projectId: "proj-1" });
      return () => h(Child);
    },
  });

  const renderer = createTestRenderer();
  const app = renderer.createApp(Root);
  app.provide(widgetProjectKey, ref("proj-1"));
  app.provide(widgetReplyKey, (text, data, summary) => replies.push({ text, data, summary }));
  app.provide(commandHostKey, createCommandHost(sdk));
  app.mount({ type: "root", children: [] });
  onTestFinished(() => app.unmount());

  expect(api.projectId).toBe("proj-1");
  expect(api.chat.chatId).toBe("chat-7");
  expect(api.chat.agentId).toBe("projector");
  expect(api.signal.aborted).toBe(false);

  api.chat.reply({ count: 3 }, "Итог");
  expect(replies).toHaveLength(1);
  expect(replies[0]).toMatchObject({ data: { count: 3 }, summary: "Итог" });

  expect(api.plugins.httpUrl("@project/corpus", "cards")).toBe(
    pluginHttpUrl(scopedPlugin, "cards"),
  );
  expect(api.plugins.httpUrl("@global/tool", "status", { scope: "global" })).toBe(
    pluginHttpUrl("@global/tool", "status"),
  );

  await expect(
    api.plugins.runCommand("@project/corpus", "tag-card", { id: 42, tag: "noun" }),
  ).resolves.toEqual({ ok: true, id: 42 });
  await expect(api.workspace.openFile("src/main.ts", { line: 12 })).resolves.toEqual({
    opened: "src/main.ts",
  });
  await expect(api.commands.run("ide.workbench.zen.toggle")).resolves.toEqual({ zen: true });

  expect(sdk.getActiveScope()).toBe("editor:proj-1");
  expect(executed).toEqual([
    {
      scope: "editor:proj-1",
      command: "tag-card",
      args: { id: 42, tag: "noun" },
      aborted: false,
    },
    {
      scope: "editor:proj-1",
      command: "ide.editor.path.open",
      args: { path: "src/main.ts", line: 12 },
    },
    {
      scope: "workbench",
      command: "ide.workbench.zen.toggle",
    },
  ]);

  app.unmount();
  expect(api.signal.aborted).toBe(true);
  await expect(api.commands.run("ide.workbench.zen.toggle")).rejects.toMatchObject({
    name: "AbortError",
  });
});

test("createProjectWidget executes trusted script with api and useWidgetApi on mount", async () => {
  const sdk = createCommandService();
  const calls = [];
  const scopedPlugin = projectPluginId("proj-2", "@p/x");

  const editor = sdk.createScope("editor:proj-2", () => ({
    surface: "editor",
    projectId: "proj-2",
  }));
  editor.registerCommand({
    id: `${pluginCommandPrefix(scopedPlugin)}probe`,
    title: "Probe",
    run: (args) => {
      calls.push(args);
      return { ok: true };
    },
  });

  const Widget = createProjectWidget(
    {
      name: "ProbeWidget",
      summary: "test",
      script: [
        "const a = useWidgetApi();",
        "void api.plugins.runCommand('@p/x', 'probe', {",
        "  projectId: api.projectId,",
        "  chatId: a.chat.chatId,",
        "  url: api.plugins.httpUrl('@p/x', 'cards'),",
        "});",
        "return { label: api.projectId };",
      ].join("\n"),
      template: "<div>{{ label }}</div>",
    },
    "proj-2",
  );

  const Root = defineComponent({
    setup() {
      provideWidgetChat({ chatId: "chat-9", agentId: "projector", projectId: "proj-2" });
      return () => h(Widget);
    },
  });

  const renderer = createTestRenderer();
  const app = renderer.createApp(Root);
  app.provide(ssrContextKey, { modules: new Set() });
  app.provide(commandHostKey, createCommandHost(sdk));
  app.mount({ type: "root", children: [] });
  onTestFinished(() => app.unmount());
  await nextTick();

  expect(calls).toEqual([
    {
      projectId: "proj-2",
      chatId: "chat-9",
      url: pluginHttpUrl(scopedPlugin, "cards"),
    },
  ]);
});
