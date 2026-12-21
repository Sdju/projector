import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<html lang="ru">
<head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"></head>
<body style="margin:0"><div id="app"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h } from "vue";
  import { createMemoryHistory, createRouter } from "vue-router";
  import { EditorView } from "@codemirror/view";
  import { pathSearchOptions, rankPaths } from "/packages/core/modules/workspace/index.ts";
  import { CommandPalette, provideIdeCommands } from "/packages/client/modules/ide/index.ts";
  import ProjectWorkspace from "/packages/client/modules/workspace/ui/ProjectWorkspace.vue";
  import { registerWorkspaceProfile } from "/packages/client/modules/workspace-api/index.ts";

  const projectId = "quick-open-test";
  const live = ["src/app.ts", "src/application.ts", "README.md"];
  const fileEntry = (path) => ({
    path, name: path.split("/").at(-1), directory: false, executable: path === "src/app.ts",
  });
  const revision = "f59da9c";
  registerWorkspaceProfile(projectId, {
    id: "fixture", layout: "editor",
    features: { terminals: false, docker: false, agent: false, settings: false, persist: false, externalFiles: false },
    providers: { files: {
      assetUrl: (path) => path,
      snapshots: true,
      async read(action, params) {
        if (action === "paths") {
          const paths = params.rev === revision ? ["src/historical.ts"] : live;
          const items = paths.map(fileEntry);
          return { paths: rankPaths(items, params.q, 30, pathSearchOptions(params)) };
        }
        if (action === "file") {
          if (params.path === "src/historical.ts" && params.rev !== revision) throw new Error("Wrong file scope");
          return { path: params.path, content: "one\\ntwo\\nthree\\nfour\\n" };
        }
        if (action === "root") return { root: "/tmp/quick-open" };
        if (action === "tree") {
          const entries = params.path === "src"
            ? live.filter((path) => path.startsWith("src/")).map(fileEntry)
            : [{ path: "src", name: "src", directory: true }, fileEntry("README.md")];
          return { entries, truncated: false };
        }
        return { entries: [], truncated: false };
      },
    } },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/", component: { render: () => null } }],
  });
  await router.push("/");
  createApp({ setup() {
    const { api } = provideIdeCommands();
    window.fixture = {
      ready: true,
      openSnapshot() {
        return api.executeCommand("ide.workbench.file.quickOpen", { rev: revision }, { scope: "editor:" + projectId });
      },
      cursorLine(panel) {
        const content = document.querySelector('[data-panel="' + panel + '"] .cm-editor');
        const state = content && EditorView.findFromDOM(content)?.state;
        return state?.doc.lineAt(state.selection.main.head).number ?? 0;
      },
    };
    return () => [
      h("header", { id: "header-tools" }),
      h("input", { id: "trigger" }),
      h(CommandPalette),
      h(ProjectWorkspace, { projectId }),
    ];
  } }).use(router).mount("#app");
</script>
</body></html>`;

test(
  "quick open ranks files, jumps to a line and opens beside from the keyboard or on mobile",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({
      pages: { "/quick-open": html },
      responses: [
        { equals: "/api/events", type: "text/event-stream", body: "" },
        { equals: "/api/ide/keybindings", type: "application/json", body: '{"bindings":[]}' },
        { startsWith: "/api/agent/jobs", type: "application/json", body: '{"jobs":[]}' },
        { startsWith: "/api/", type: "application/json", body: "{}" },
      ],
    });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.viewport(1200);
    await browser.open(fixture.url("/quick-open"));
    const dialog = 'dialog[aria-label="Быстро открыть файл"]';
    const query = `${dialog} [role=combobox]`;
    const insertQuery = async (text) => {
      await expect
        .poll(() => browser.evaluate(`document.activeElement.matches(${JSON.stringify(query)})`))
        .toBe(true);
      await browser.call("Input.insertText", { text });
    };
    const results = () =>
      browser.evaluate(
        `[...document.querySelectorAll(${JSON.stringify(dialog + " [role=option] button")})].map((row) => row.title)`,
      );
    async function ctrl(key, code, windowsVirtualKeyCode) {
      for (const type of ["keyDown", "keyUp"])
        await browser.call("Input.dispatchKeyEvent", {
          type,
          key,
          code,
          windowsVirtualKeyCode,
          modifiers: 2,
        });
    }
    const sourceFolder = '[role="treeitem"][data-path="src"]';
    await expect
      .poll(() => browser.evaluate(`!!document.querySelector(${JSON.stringify(sourceFolder)})`))
      .toBe(true);
    await browser.click(sourceFolder);
    await browser.click("#trigger");
    await ctrl("p", "KeyP", 80);
    await insertQuery("app:3");
    await expect.poll(results).toEqual(["src/app.ts", "src/application.ts"]);
    await expect
      .poll(() =>
        browser.evaluate(`(() => {
      const styles = (icon) => [
        icon.dataset.icon, getComputedStyle(icon).color, getComputedStyle(icon.firstElementChild).maskImage,
      ];
      return ["src/app.ts", "src/application.ts"].map((path) => {
        const tree = document.querySelector('[role="treeitem"][data-path="' + path + '"] .file-icon');
        const result = document.querySelector(${JSON.stringify(dialog)} + ' [title="' + path + '"] .file-icon');
        const rendered = result && styles(result);
        return rendered && tree && JSON.stringify(rendered) === JSON.stringify(styles(tree)) && rendered[0];
      });
    })()`),
      )
      .toEqual(["executable", "typescript"]);
    await browser.key("ArrowDown");
    await browser.key("Enter");
    await expect
      .poll(() => browser.evaluate(`window.fixture.cursorLine("src/application.ts:file")`))
      .toBe(3);
    const tabState = (name) =>
      browser.evaluate(`(() => {
      const tab = [...document.querySelectorAll('.workspace-tab')].find(
        (tab) => tab.querySelector('[role=tab]')?.textContent === ${JSON.stringify(name)},
      );
      return tab ? (tab.classList.contains('preview') ? 'preview' : 'pinned') : 'closed';
    })()`);
    await expect.poll(() => tabState("application.ts")).toBe("preview");

    await ctrl("p", "KeyP", 80);
    await expect.poll(results).toEqual(["src/application.ts"]);
    await insertQuery("src/app.ts:2");
    await expect.poll(results).toEqual(["src/app.ts", "src/application.ts"]);
    await browser.key("Enter");
    await expect
      .poll(() => browser.evaluate(`window.fixture.cursorLine("src/app.ts:file")`))
      .toBe(2);
    expect(await tabState("application.ts")).toBe("closed");
    expect(await tabState("app.ts")).toBe("preview");

    await ctrl("p", "KeyP", 80);
    await expect.poll(results).toEqual(["src/app.ts", "src/application.ts"]);
    await insertQuery("src/application.ts:3");
    await expect.poll(results).toEqual(["src/application.ts"]);
    await ctrl("Enter", "Enter", 13);
    await expect
      .poll(() => browser.evaluate(`window.fixture.cursorLine("src/application.ts:file")`))
      .toBe(3);
    expect(await tabState("application.ts")).toBe("pinned");
    expect(await tabState("app.ts")).toBe("preview");
    expect(
      await browser.evaluate(`
      document.querySelector('[data-panel="src/app.ts:file"]').closest('[data-group]').dataset.group !==
      document.querySelector('[data-panel="src/application.ts:file"]').closest('[data-group]').dataset.group
    `),
    ).toBe(true);

    await browser.evaluate("window.fixture.openSnapshot()");
    await expect.poll(results).toEqual(["src/historical.ts"]);
    await browser.key("Escape");
    await expect.poll(() => browser.evaluate(`!document.querySelector('dialog[open]')`)).toBe(true);
    expect(await browser.evaluate("document.activeElement.id")).toBe("trigger");

    // Clicking the dimmed backdrop closes the dialog too.
    await ctrl("p", "KeyP", 80);
    await expect
      .poll(() => browser.evaluate(`!!document.querySelector(${JSON.stringify(dialog)})?.open`))
      .toBe(true);
    await browser.evaluate(`document.querySelector(${JSON.stringify(dialog)}).click()`);
    await expect.poll(() => browser.evaluate(`!document.querySelector('dialog[open]')`)).toBe(true);

    await browser.call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 700,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await browser.call("Emulation.setTouchEmulationEnabled", { enabled: true });
    async function tap(selector) {
      const point = await browser.targetPoint(selector);
      await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await tap('.mobile-surfaces [data-command="ide.workbench.file.quickOpen"]');
    await expect.poll(results).toEqual(["src/application.ts", "src/app.ts"]);
    await tap(query);
    await insertQuery("application");
    await expect.poll(results).toEqual(["src/application.ts"]);
    await tap(`${dialog} [role=option] button`);
    await expect.poll(() => browser.evaluate(`!document.querySelector('dialog[open]')`)).toBe(true);
    expect(await tabState("application.ts")).toBe("pinned");

    await browser.call("Emulation.setTouchEmulationEnabled", { enabled: false });
    await browser.viewport(1200);
    // Mobile Quick Open deliberately focuses the close button instead of the input.
    await expect
      .poll(() => browser.evaluate("!document.querySelector('.mobile-surfaces')"))
      .toBe(true);
    await browser.evaluate("window.fixture.openSnapshot()");
    await insertQuery("hist:4:2");
    await expect.poll(results).toEqual(["src/historical.ts"]);
    await browser.key("Enter");
    await expect
      .poll(() => browser.evaluate(`window.fixture.cursorLine("src/historical.ts:rev:f59da9c")`))
      .toBe(4);
    expect(await tabState("historical.ts")).toBe("preview");
    await ctrl("p", "KeyP", 80);
    await expect.poll(results).toEqual(["src/historical.ts"]);
    expect(browser.errors).toEqual([]);
  },
);
