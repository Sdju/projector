import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<meta name="viewport" content="width=device-width, initial-scale=1">
<div id="app"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h, onMounted } from "vue";
  import { createMemoryHistory, createRouter } from "vue-router";
  import { provideIdeCommands } from "/packages/client/modules/ide/index.ts";
  import { registerBuiltinClientAgents } from "/packages/client/app/agents.ts";
  import AppShell from "/packages/client/app/layouts/AppShell.vue";
  import { ProjectWorkspace, registerDockItem } from "/packages/client/modules/workspace/index.ts";
  import { registerWorkspaceProfile, workspaceAside, workspaceUtility } from "/packages/client/modules/workspace-api/index.ts";

  registerBuiltinClientAgents();
  const projectId = "mobile-dock-test";
  registerWorkspaceProfile(projectId, {
    id: "mobile-dock-test",
    layout: "full",
    aside: workspaceAside,
    utility: workspaceUtility,
    tabs: [],
    features: { terminals: true, agent: true, settings: true, persist: false },
    providers: {
      files: {
        assetUrl: (path) => path,
        read: async (action) =>
          action === "root"
            ? { root: "/tmp/mobile-dock-test" }
            : { entries: [], items: [], children: [], total: 0 },
      },
    },
  });

  window.dockWidgetMounts = 0;
  registerDockItem({
    id: "plugin:status",
    title: "Status Widget",
    icon: "sparkles",
    edge: "bottom",
    component: {
      setup() {
        onMounted(() => window.dockWidgetMounts++);
        return () => h("span", { class: "custom-status-widget" }, "OK 42%");
      },
    },
  });

  const fetchApi = window.fetch.bind(window);
  window.fetch = (url, options) => {
    if (typeof url === "string" && url.startsWith("/api/")) {
      if (url === "/api/ide/hidden-actions")
        return Promise.resolve(Response.json({ hidden: ["dock:balance"] }));
      if (url === "/api/ide/action-order") return Promise.resolve(Response.json({}));
      if (url.includes("/terminals"))
        return Promise.resolve(
          Response.json({
            sessions: [
              {
                id: "term-1",
                projectId,
                kind: "shell",
                title: "bash",
                status: "exited",
                exitCode: 0,
              },
            ],
          }),
        );
      if (url === "/api/agent/jobs") return Promise.resolve(Response.json({ jobs: [] }));
      if (url === "/api/projects") return Promise.resolve(Response.json({ projects: [] }));
      if (url === "/api/launcher/settings")
        return Promise.resolve(Response.json({ rightPanel: true, agentModes: {} }));
      return Promise.resolve(Response.json({}));
    }
    return fetchApi(url, options);
  };

  const currentProject = { id: projectId, path: "/tmp/mobile-dock-test", name: "Mobile Test" };
  const Page = {
    render: () =>
      h("div", { class: "project-page" }, [
        h(
          ProjectWorkspace,
          { projectId },
          {
            "project-run": () => h("button", { class: "run-btn", type: "button" }, "Run"),
          },
        ),
      ]),
  };

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: "launcher", component: { render: () => null } },
      { path: "/projects/:projectPath(.*)+", name: "project", component: Page },
    ],
  });
  await router.push("/projects/tmp-mobile-dock-test");
  await router.isReady();

  const app = createApp({
    setup() {
      provideIdeCommands();
      return () => h(AppShell, { currentProject }, { default: () => h(Page) });
    },
  });
  app.use(router);
  app.mount("#app");
  window.fixture = { ready: true };
</script>`;

test.skipIf(!chromium)(
  "desktop to mobile transition, mobile dock sheet, right-bar sections and return to desktop work without errors",
  { timeout: 60000 },
  async () => {
    const fixture = await createBrowserFixture({
      pages: { "/__mobile-dock": html },
      responses: [
        { equals: "/api/events", type: "text/event-stream", body: "" },
        { equals: "/api/launcher/settings", type: "application/json", body: '{"rightPanel":true}' },
        { startsWith: "/api/", type: "application/json", body: "{}" },
      ],
    });
    const browser = await createChromium(fixture.directory);
    await browser.viewport(1280, 800);
    await browser.open(fixture.url("/__mobile-dock"));
    const waitFor = async (expr, timeout = 5000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (await browser.evaluate(`Boolean(${expr})`)) return;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      const errors = browser.errors.map((error) => error.exception?.description ?? error.text);
      throw new Error(`Timed out waiting for: ${expr}\n${errors.join("\n")}`);
    };
    try {
      await waitFor("window.fixture?.ready && document.querySelector('.status-bar') !== null");
      await waitFor("document.querySelector('.workspace > .aside') !== null");
      await waitFor("document.querySelector('.status-bar .custom-status-widget') !== null");
      expect(browser.errors.filter((error) => error.exception)).toEqual([]);

      // Transition from desktop -> tablet -> mobile viewport.
      await browser.viewport(850, 800);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await browser.viewport(390, 844);
      await waitFor("document.querySelector('.mobile-surfaces') !== null");
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(browser.errors).toEqual([]);

      // Open mobile menu sheet via burger button.
      await browser.click('.mobile-surfaces [data-command="ide.workbench.mobile.menu.toggle"]');
      await waitFor(
        "document.querySelector('.mobile-sheet[aria-label=\"Меню и индикаторы\"]') !== null",
      );
      await waitFor("document.querySelector('.mobile-sheet .custom-status-widget') !== null");
      expect(
        await browser.evaluate("document.querySelector('.mobile-sheet .run-btn')?.textContent"),
      ).toBe("Run");
      expect(browser.errors.filter((error) => error.exception)).toEqual([]);

      // Close mobile menu sheet.
      await browser.click('.mobile-sheet button[aria-label="Закрыть меню"]');
      await waitFor(
        "document.querySelector('.mobile-sheet[aria-label=\"Меню и индикаторы\"]') === null",
      );

      // Switch to files surface and verify right-bar section ("trajectory") is available in picker.
      await browser.click('.mobile-surfaces button[aria-label="Файлы"]');
      await waitFor("document.querySelector('.picker-bar .current') !== null");
      await new Promise((resolve) => setTimeout(resolve, 300));
      await browser.click(".picker-bar .current");
      await waitFor("document.querySelectorAll('.sidebar-section-item').length > 0");
      const titles = await browser.evaluate(
        "[...document.querySelectorAll('.sidebar-section-item .label')].map((el) => el.textContent)",
      );
      expect(titles).toContain("Траектория");
      expect(titles).not.toContain("Терминалы");

      // Return to desktop viewport.
      await browser.viewport(1280, 800);
      await waitFor("document.querySelector('.status-bar .custom-status-widget') !== null");
      expect(await browser.evaluate("window.dockWidgetMounts")).toBe(1);
      expect(browser.errors.filter((error) => error.exception)).toEqual([]);
    } finally {
      await browser.close();
      await fixture.close();
    }
  },
);
