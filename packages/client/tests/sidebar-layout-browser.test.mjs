import { expect, test } from "vite-plus/test";
import { agentFeedResponses } from "../../../tests/fixtures/agent-feed.mjs";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<div id="header-tools"></div><div id="app" style="height: 780px"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h, onMounted } from "vue";
  import { createMemoryHistory, createRouter } from "vue-router";
  import { provideIdeCommands } from "/packages/client/modules/ide/index.ts";
  import { ProjectWorkspace, registerDockItem } from "/packages/client/modules/workspace/index.ts";
  import { registerWorkspaceProfile, workspaceAside } from "/packages/client/modules/workspace-api/index.ts";

  const projectId = "sidebar-test";
  registerWorkspaceProfile(projectId, {
    id: "sidebar-test",
    layout: "editor",
    aside: workspaceAside,
    sidebar: [
      { id: "child", group: "files", kind: "test", title: "Child" },
      { id: "hidden-test", kind: "test", title: "Hidden" },
      { id: "anchor-test", kind: "test", title: "Anchor" },
      { id: "last-test", kind: "test", title: "Last" },
    ],
    utility: [{ id: "utility", kind: "test", title: "Utility" }],
    providers: { files: {
      assetUrl: (path) => path,
      read: async (action) => action === "root"
        ? { root: "/tmp/sidebar-test" }
        : { entries: [], items: [], children: [], total: 0 },
    } },
  });
  window.dockWidgetMounts = 0;
  registerDockItem({
    id: "plugin:stateful",
    title: "Stateful",
    icon: "sparkles",
    edge: "top",
    component: {
      setup() {
        onMounted(() => window.dockWidgetMounts++);
        return () => h("input", { id: "dock-stateful" });
      },
    },
  });
  const fetchApi = window.fetch.bind(window);
  window.fetch = (url, options) => {
    if (url === "/api/ide/hidden-actions") {
      let hidden = JSON.parse(sessionStorage.getItem("hidden-fixture") ?? "[]");
      if (options?.method === "PUT") {
        const { id, hidden: hide } = JSON.parse(options.body);
        hidden = hide ? [...new Set([...hidden, id])] : hidden.filter((key) => key !== id);
        sessionStorage.setItem("hidden-fixture", JSON.stringify(hidden));
      }
      return Promise.resolve(Response.json({ hidden }));
    }
    if (url !== "/api/ide/action-order") return fetchApi(url, options);
    const data = JSON.parse(sessionStorage.getItem("order-fixture") ?? "{}");
    if (options?.method === "PUT") {
      const body = JSON.parse(options.body);
      const control = window.actionOrderControl;
      if (control) {
        control.puts++;
        if (control.fail?.(control.puts, body)) {
          return Promise.resolve(Response.json({ error: "injected" }, { status: 500 }));
        }
      }
      const entries = body.updates ?? [{ scope: body.scope, ids: body.ids }];
      for (const { scope, ids } of entries) data[scope] = ids;
      sessionStorage.setItem("order-fixture", JSON.stringify(data));
    }
    return Promise.resolve(Response.json(data));
  };
  const sidebarViews = {
    files: {
      icon: "files",
      component: { render: () => h("input", { id: "file-view" }) },
      props: () => ({}),
    },
    test: {
      icon: "folder-tree",
      component: { render: () => h("div") },
      props: () => ({}),
    },
  };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: "/", component: { render: () => null } }],
  });
  await router.push("/");
  createApp({
    setup() {
      provideIdeCommands();
      return () =>
        h(
          ProjectWorkspace,
          { projectId, sidebarViews },
          { "project-repository": () => h("button", { id: "repository-widget" }, "Repository") },
        );
    },
  }).use(router).mount("#app");
  const sdk = window.projector.ide;
  window.fixture = {
    ready: true,
    run(id, args) {
      const editor = sdk.getScopes().find((scope) => scope.context.surface === "editor");
      return sdk.executeCommand(id, args, { scope: editor.id });
    },
  };
</script>`;

const left = ".workspace > .sidebar:not(.aside)";
const right = ".workspace > .aside";
const section = (side, name) => `${side} nav button[aria-label="${name}"]`;
const exists = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`;
const waitFor = (browser, expression) =>
  expect.poll(() => browser.evaluate(expression), { timeout: 8000 }).toBe(true);

test(
  "sidebar groups keep their side and both panels preserve hidden positions across reordering",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({
      pages: { "/__sidebar": html },
      responses: [
        ...agentFeedResponses,
        { equals: "/api/launcher/settings", type: "application/json", body: '{"rightPanel":true}' },
        { equals: "/api/events", type: "text/event-stream", body: "" },
        { startsWith: "/api/", type: "application/json", body: "{}" },
      ],
    });
    const browser = await createChromium(fixture.directory);
    onTestFinished(async () => {
      await browser.close();
      await fixture.close();
    });
    await browser.viewport(1280, 820);
    await browser.open(fixture.url("/__sidebar"));
    const filesRight = section(right, "Файлы");
    const filesLeft = section(left, "Файлы");
    const terminals = section(right, "Терминалы");
    await waitFor(browser, exists(terminals));
    await waitFor(browser, exists('[data-item="action:project-repository"] #repository-widget'));
    await browser.evaluate('window.originalFileView = document.querySelector("#file-view")');

    const point = (selector, y = 0.5, x = 0.5) =>
      browser.evaluate(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: r.x + r.width * ${x}, y: r.y + r.height * ${y} };
      })()`);
    const mouse = (type, at, button = "left") =>
      browser.call("Input.dispatchMouseEvent", {
        type,
        ...at,
        button,
        buttons: type === "mouseReleased" ? 0 : button === "right" ? 2 : 1,
        clickCount: 1,
      });
    async function startDrag(selector) {
      const from = await point(selector);
      await mouse("mousePressed", from);
      await mouse("mouseMoved", { ...from, x: from.x + 8 });
      await waitFor(browser, exists(".side-group.dragging"));
    }

    await startDrag(filesLeft);
    const to = await point(terminals, 0.2);
    await mouse("mouseMoved", to);
    await mouse("mouseMoved", { ...to, y: to.y + 1 });
    await waitFor(browser, exists(`${right} .drop-before`));
    await mouse("mouseReleased", to);
    await waitFor(browser, exists(filesRight));
    expect(await browser.evaluate(exists(section(right, "Child")))).toBe(true);
    expect(
      await browser.evaluate(
        `document.querySelector('${right} #file-view') === window.originalFileView`,
      ),
    ).toBe(true);
    expect(await browser.evaluate(exists(filesLeft))).toBe(false);

    // Utility moves to the bottom of the right rail directly when hovered near its bottom edge.
    await startDrag(section(left, "Utility"));
    expect(
      await browser.evaluate(
        exists(".rail-drop-line, .rail-align-drop, .empty-drop, .rail-drop-target"),
      ),
    ).toBe(false);
    const rightBottom = await point(`${right} nav`, 0.98);
    await mouse("mouseMoved", rightBottom);
    await mouse("mouseMoved", { ...rightBottom, y: rightBottom.y + 1 });
    await waitFor(browser, exists(`${right} .rail-drop-line[data-align="end"]`));
    await mouse("mouseReleased", rightBottom);
    await waitFor(browser, exists(section(right, "Utility")));

    await browser.open(fixture.url("/__sidebar"));
    await waitFor(browser, exists(filesRight));
    await browser.evaluate(
      'window.fixture.run("ide.workbench.section.show", { section: "files" })',
    );
    await waitFor(
      browser,
      `Boolean(document.querySelector('${right} #file-view')?.getBoundingClientRect().width)`,
    );
    await browser.evaluate(
      'window.fixture.run("ide.workbench.rightPanel.toggle", { enabled: false })',
    );
    await waitFor(browser, exists(filesLeft));
    await browser.evaluate(
      'window.fixture.run("ide.workbench.rightPanel.toggle", { enabled: true })',
    );
    await waitFor(browser, exists(filesRight));

    const child = await point(section(right, "Child"));
    await mouse("mousePressed", child, "right");
    await mouse("mouseReleased", child, "right");
    const moveLeft = ':popover-open [role="menuitem"][data-command="ide.workbench.section.move"]';
    await waitFor(browser, exists(moveLeft));
    expect(await browser.evaluate(`document.querySelector('${moveLeft}').textContent.trim()`)).toBe(
      "Переместить влево",
    );
    await browser.click(moveLeft);
    await waitFor(browser, exists(filesLeft));
    expect(await browser.evaluate(exists(section(left, "Child")))).toBe(true);
    expect(await browser.evaluate(exists(filesRight))).toBe(false);
    await browser.evaluate(`(() => {
      sessionStorage.setItem("order-fixture", JSON.stringify({
        toolbar: ["media", "analytics", "settings", "layout"],
        "sidebar-layout:sidebar-test": ["left:files", "left:hidden-test", "left:anchor-test", "left:last-test"],
      }));
      sessionStorage.setItem("hidden-fixture", JSON.stringify(["toolbar:analytics", "sidebar:hidden-test"]));
    })()`);
    await browser.open(fixture.url("/__sidebar"));
    const media = '[data-item="action:media"] button';
    const settings = '[data-item="action:settings"] button';
    const analytics = '[data-item="action:analytics"] button';
    const hidden = section(left, "Hidden");
    const anchor = section(left, "Anchor");
    const last = section(left, "Last");
    await waitFor(
      browser,
      `${exists(last)} && ${exists(settings)} && !${exists(hidden)} && !${exists(analytics)}`,
    );

    await startDrag(last);
    const sidebarInsert = await point(anchor, 0.2);
    await mouse("mouseMoved", sidebarInsert);
    await mouse("mouseMoved", { ...sidebarInsert, y: sidebarInsert.y + 1 });
    await waitFor(browser, exists(`${left} .side-group.drop-before`));
    await mouse("mouseReleased", sidebarInsert);
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture"))["sidebar-layout:sidebar-test"][2] === "left:last-test"',
    );

    const from = await point(settings);
    await mouse("mousePressed", from);
    await mouse("mouseMoved", { ...from, y: from.y + 8 });
    await waitFor(browser, exists(".dock-item.dragging"));
    const toolbarInsert = await point(media, 0.2, 0.2);
    await mouse("mouseMoved", toolbarInsert);
    await expect
      .poll(
        async () => {
          await mouse("mouseMoved", toolbarInsert);
          return browser.evaluate(exists(".dock-item.drop-before"));
        },
        { timeout: 8000 },
      )
      .toBe(true);
    await mouse("mouseReleased", toolbarInsert);
    await waitFor(
      browser,
      '(() => { const ids = JSON.parse(sessionStorage.getItem("order-fixture"))["dock-order"]; return ids.indexOf("action:settings") < ids.indexOf("action:media"); })()',
    );

    await browser.open(fixture.url("/__sidebar"));
    await waitFor(
      browser,
      `${exists(last)} && ${exists(settings)} && !${exists(hidden)} && !${exists(analytics)}`,
    );
    expect(
      await browser.evaluate(
        "document.querySelectorAll('[data-command=\"ide.workbench.dock.settings.toggle\"]').length",
      ),
    ).toBe(1);
    expect(
      await browser.evaluate(
        'document.querySelectorAll(\'[data-command="ide.workbench.actions.hidden.toggle"], [data-command="ide.workbench.section.hidden.toggle"]\').length',
      ),
    ).toBe(0);
    await browser.click('[data-command="ide.workbench.dock.settings.toggle"]');
    await waitFor(browser, exists('[aria-label="Показать «Аналитика расхода»"]'));
    expect(await browser.evaluate(exists('.island [data-item="action:settings"]'))).toBe(false);
    expect(await browser.evaluate(exists('.island [data-section="anchor-test"]'))).toBe(false);
    expect(await browser.evaluate(exists(".island select"))).toBe(false);
    await browser.click('[aria-label="Показать «Аналитика расхода»"]');
    await waitFor(browser, exists(analytics));
    await waitFor(browser, exists('[aria-label="Показать «Hidden»"]'));
    await browser.click('[aria-label="Показать «Hidden»"]');
    await waitFor(browser, exists(hidden));
    await browser.click('[data-command="ide.workbench.dock.settings.toggle"]');
    const elementsTrigger = '.status-bar [data-item="action:elements"] button';
    await waitFor(browser, exists(elementsTrigger));
    const elementsFrom = await point(elementsTrigger);
    await mouse("mousePressed", elementsFrom);
    await mouse("mouseMoved", { ...elementsFrom, y: elementsFrom.y - 8 });
    await waitFor(browser, exists(".dock-item.dragging"));
    const elementsTop = await point('.toolbar .dock-items[data-edge="top"][data-align="start"]');
    await mouse("mouseMoved", elementsTop);
    await mouse("mouseMoved", { ...elementsTop, x: elementsTop.x + 1 });
    await mouse("mouseReleased", elementsTop);
    await waitFor(browser, exists('.toolbar [data-item="action:elements"]'));
    const elementsPoint = await point('.toolbar [data-item="action:elements"] button');
    await mouse("mousePressed", elementsPoint, "right");
    await mouse("mouseReleased", elementsPoint, "right");
    await waitFor(
      browser,
      exists(':popover-open [role="menuitem"][data-command="ide.workbench.dock.item.place"]'),
    );
    expect(
      await browser.evaluate(
        exists(
          ':popover-open [role="menuitem"][data-command="ide.workbench.dock.item.visibility.set"]',
        ),
      ),
    ).toBe(false);
    await browser.click(
      ':popover-open [role="menuitem"][data-command="ide.workbench.dock.item.place"]',
    );
    await waitFor(browser, exists('.status-bar [data-item="action:elements"]'));
    const precedes = (first, second) =>
      `Boolean(document.querySelector(${JSON.stringify(first)}).compareDocumentPosition(document.querySelector(${JSON.stringify(second)})) & Node.DOCUMENT_POSITION_FOLLOWING)`;
    await waitFor(browser, `${precedes(analytics, settings)} && ${precedes(settings, media)}`);
    expect(await browser.evaluate(`${precedes(hidden, last)} && ${precedes(last, anchor)}`)).toBe(
      true,
    );

    const launch = '[data-item="action:session"]';
    await waitFor(browser, exists(launch));
    await browser.evaluate(
      'window.fixture.run("ide.workbench.dock.item.move", { edge: "top", align: "end", from: "action:settings", to: "action:session", after: false })',
    );
    await waitFor(
      browser,
      '(() => { const ids = JSON.parse(sessionStorage.getItem("order-fixture"))["dock-order"]; return ids.indexOf("action:settings") < ids.indexOf("action:session"); })()',
    );

    await browser.evaluate('window.originalDockWidget = document.querySelector("#dock-stateful")');
    await browser.evaluate(
      'window.fixture.run("ide.workbench.dock.item.place", { item: "plugin:stateful", edge: "bottom", align: "start" })',
    );
    await waitFor(browser, exists('.status-bar [data-item="plugin:stateful"] #dock-stateful'));
    expect(
      await browser.evaluate(
        'document.querySelector("#dock-stateful") === window.originalDockWidget && window.dockWidgetMounts === 1',
      ),
    ).toBe(true);

    const alignLeftFrom = await point(settings);
    await mouse("mousePressed", alignLeftFrom);
    await mouse("mouseMoved", { ...alignLeftFrom, y: alignLeftFrom.y + 8 });
    await waitFor(browser, exists(".dock-item.dragging"));
    const alignLeft = await point('.toolbar .dock-items[data-edge="top"][data-align="start"]');
    await mouse("mouseMoved", alignLeft);
    await mouse("mouseMoved", { ...alignLeft, x: alignLeft.x + 1 });
    await mouse("mouseReleased", alignLeft);
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture"))["dock:top:start"]?.includes("action:settings")',
    );
    await browser.open(fixture.url("/__sidebar"));
    await waitFor(browser, `${exists(settings)} && ${precedes(settings, ".toolbar-spacer")}`);

    const alignRightFrom = await point(settings);
    await mouse("mousePressed", alignRightFrom);
    await mouse("mouseMoved", { ...alignRightFrom, y: alignRightFrom.y + 8 });
    await waitFor(browser, exists(".dock-item.dragging"));
    const alignRight = await point('.toolbar .dock-items[data-edge="top"][data-align="end"]');
    await mouse("mouseMoved", alignRight);
    await mouse("mouseMoved", { ...alignRight, x: alignRight.x + 1 });
    await mouse("mouseReleased", alignRight);
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture"))["dock:top:end"]?.includes("action:settings")',
    );
    await browser.open(fixture.url("/__sidebar"));
    await waitFor(browser, `${exists(settings)} && ${precedes(".toolbar-spacer", settings)}`);

    await startDrag(last);
    const leftBottom = await point(`${left} nav`, 0.95);
    await mouse("mouseMoved", leftBottom);
    await mouse("mouseMoved", { ...leftBottom, y: leftBottom.y + 1 });
    await waitFor(browser, exists(`${left} .side-group.drop-after`));
    await mouse("mouseReleased", leftBottom);
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture"))["sidebar-align:sidebar-test"]?.includes("end:last-test")',
    );
    await browser.open(fixture.url("/__sidebar"));
    await waitFor(browser, `${exists(last)} && ${precedes(`${left} .rail-divider`, last)}`);

    await startDrag(last);
    const leftTop = await point(anchor, 0.2);
    await mouse("mouseMoved", leftTop);
    await mouse("mouseMoved", { ...leftTop, y: leftTop.y + 1 });
    await waitFor(browser, exists(`${left} .side-group.drop-before`));
    await mouse("mouseReleased", leftTop);
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture"))["sidebar-align:sidebar-test"]?.includes("start:last-test")',
    );
    await browser.open(fixture.url("/__sidebar"));
    await waitFor(browser, `${exists(last)} && ${precedes(last, anchor)}`);

    // Right-rail sections can be dragged directly into an exact position on the left rail.
    const terminalsLeft = section(left, "Терминалы");
    await waitFor(browser, exists(terminals));
    await startDrag(terminals);
    const beforeAnchor = await point(anchor, 0.2);
    await mouse("mouseMoved", beforeAnchor);
    await mouse("mouseMoved", { ...beforeAnchor, y: beforeAnchor.y + 1 });
    await waitFor(browser, exists(`${left} .side-group.drop-before`));
    await mouse("mouseReleased", beforeAnchor);
    await waitFor(browser, `${exists(terminalsLeft)} && ${precedes(terminalsLeft, anchor)}`);
    expect(await browser.evaluate(exists(terminals))).toBe(false);

    // Dropping near the bottom of the opposite rail transfers side AND sets alignment in one step.
    await startDrag(last);
    const rightEnd = await point(`${right} nav`, 0.98);
    await mouse("mouseMoved", rightEnd);
    await mouse("mouseMoved", { ...rightEnd, y: rightEnd.y + 1 });
    await waitFor(browser, exists(`${right} .rail-drop-line[data-align="end"]`));
    await mouse("mouseReleased", rightEnd);
    await waitFor(browser, exists(section(right, "Last")));
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture"))["sidebar-align:sidebar-test"]?.includes("end:last-test")',
    );
    expect(browser.errors.filter((error) => "exception" in error)).toEqual([]);
  },
);

test(
  "sidebar cross-side align moves persist atomically and survive rejected writes",
  { skip: !chromium, timeout: 60000 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({
      pages: { "/__sidebar-atomic": html },
      responses: [
        ...agentFeedResponses,
        { equals: "/api/launcher/settings", type: "application/json", body: '{"rightPanel":true}' },
        { equals: "/api/events", type: "text/event-stream", body: "" },
        { startsWith: "/api/", type: "application/json", body: "{}" },
      ],
    });
    const browser = await createChromium(fixture.directory);
    onTestFinished(async () => {
      await browser.close();
      await fixture.close();
    });
    await browser.viewport(1280, 820);
    await browser.open(fixture.url("/__sidebar-atomic"));
    await browser.evaluate(`sessionStorage.setItem("order-fixture", JSON.stringify({
      sidebar: ["last-test", "anchor-test"],
      "sidebar-layout:other-project": ["right:files"],
      "sidebar-align:other-project": ["end:files"],
    }))`);
    await browser.open(fixture.url("/__sidebar-atomic"));
    const filesLeft = section(left, "Файлы");
    const filesRight = section(right, "Файлы");
    const terminals = section(right, "Терминалы");
    const last = section(left, "Last");
    const anchor = section(left, "Anchor");
    const precedes = (first, second) =>
      `Boolean(document.querySelector(${JSON.stringify(first)}).compareDocumentPosition(document.querySelector(${JSON.stringify(second)})) & Node.DOCUMENT_POSITION_FOLLOWING)`;
    await waitFor(browser, `${exists(terminals)} && ${exists(last)}`);
    expect(await browser.evaluate(precedes(last, anchor))).toBe(true);

    // Same-side reorder before an explicit project layout keeps global legacy scope.
    await browser.evaluate(
      'window.fixture.run("ide.workbench.section.move", { from: "anchor-test", to: "last-test", after: false })',
    );
    await waitFor(
      browser,
      'JSON.parse(sessionStorage.getItem("order-fixture")).sidebar[0] === "anchor-test"',
    );
    let stored = await browser.evaluate('JSON.parse(sessionStorage.getItem("order-fixture"))');
    expect(stored["sidebar-layout:sidebar-test"]).toBeUndefined();
    expect(stored["sidebar-layout:other-project"]).toEqual(["right:files"]);

    const point = (selector, y = 0.5, x = 0.5) =>
      browser.evaluate(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: r.x + r.width * ${x}, y: r.y + r.height * ${y} };
      })()`);
    const mouse = (type, at) =>
      browser.call("Input.dispatchMouseEvent", {
        type,
        ...at,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      });

    // Cross-side move with simultaneous align change: allow first PUT, reject any second PUT.
    await browser.evaluate(`(() => {
      const input = document.querySelector("#file-view");
      window.originalFileView = input;
      input.value = "typed draft";
      window.actionOrderControl = { puts: 0, fail: (n) => n > 1 };
    })()`);
    const from = await point(filesLeft);
    await mouse("mousePressed", from);
    await mouse("mouseMoved", { ...from, x: from.x + 8 });
    await waitFor(browser, exists(".side-group.dragging"));
    const rightEnd = await point(`${right} nav`, 0.98);
    await mouse("mouseMoved", rightEnd);
    await mouse("mouseMoved", { ...rightEnd, y: rightEnd.y + 1 });
    await waitFor(browser, exists(`${right} .rail-drop-line[data-align="end"]`));
    await mouse("mouseReleased", rightEnd);
    await waitFor(browser, exists(filesRight));
    expect(await browser.evaluate("window.actionOrderControl.puts")).toBe(1);
    stored = await browser.evaluate('JSON.parse(sessionStorage.getItem("order-fixture"))');
    expect(stored["sidebar-layout:sidebar-test"]).toContain("right:files");
    expect(stored["sidebar-align:sidebar-test"]).toContain("end:files");
    expect(stored["sidebar-layout:other-project"]).toEqual(["right:files"]);
    expect(stored["sidebar"].slice(0, 2)).toEqual(["anchor-test", "last-test"]);
    expect(
      await browser.evaluate(
        `document.querySelector('${right} #file-view') === window.originalFileView && document.querySelector('${right} #file-view').value === "typed draft"`,
      ),
    ).toBe(true);

    // Rejected PUT keeps previous layout both in UI and after reload.
    await browser.evaluate("window.actionOrderControl = { puts: 0, fail: () => true }");
    await browser.evaluate(
      'window.fixture.run("ide.workbench.section.move", { from: "files", side: "left", align: "start", to: "anchor-test", after: false })',
    );
    expect(await browser.evaluate("window.actionOrderControl.puts")).toBe(1);
    expect(await browser.evaluate(exists(filesRight))).toBe(true);
    expect(await browser.evaluate(exists(filesLeft))).toBe(false);
    await browser.evaluate("window.actionOrderControl = null");
    await browser.open(fixture.url("/__sidebar-atomic"));
    await waitFor(browser, exists(filesRight));
    expect(await browser.evaluate(exists(filesLeft))).toBe(false);

    // Rapid consecutive cross-side moves are serialized and survive reload.
    await browser.evaluate(`Promise.all([
      window.fixture.run("ide.workbench.section.move", { from: "anchor-test", side: "right", to: "files", after: true }),
      window.fixture.run("ide.workbench.section.move", { from: "last-test", side: "right", to: "anchor-test", after: true }),
    ])`);
    const anchorRight = section(right, "Anchor");
    const lastRight = section(right, "Last");
    await waitFor(browser, `${exists(anchorRight)} && ${exists(lastRight)}`);
    stored = await browser.evaluate('JSON.parse(sessionStorage.getItem("order-fixture"))');
    expect(
      stored["sidebar-layout:sidebar-test"].filter(
        (id) => id === "right:files" || id === "right:anchor-test" || id === "right:last-test",
      ),
    ).toEqual(["right:files", "right:anchor-test", "right:last-test"]);
    expect(stored["sidebar-align:sidebar-test"]).toContain("end:anchor-test");

    await browser.open(fixture.url("/__sidebar-atomic"));
    await waitFor(browser, `${exists(filesRight)} && ${exists(lastRight)}`);
    expect(
      await browser.evaluate(
        `${precedes(filesRight, anchorRight)} && ${precedes(anchorRight, lastRight)}`,
      ),
    ).toBe(true);

    // Disabling the right panel and reordering on the fallback rail keep saved desktop sides.
    await browser.evaluate(
      'window.fixture.run("ide.workbench.rightPanel.toggle", { enabled: false })',
    );
    await waitFor(browser, exists(filesLeft));
    await browser.evaluate(
      'window.fixture.run("ide.workbench.section.move", { from: "last-test", to: "files", after: false })',
    );
    await waitFor(
      browser,
      '(() => { const ids = JSON.parse(sessionStorage.getItem("order-fixture"))["sidebar-layout:sidebar-test"]; return ids.indexOf("right:last-test") < ids.indexOf("right:files"); })()',
    );
    await browser.viewport(500, 820);
    await browser.viewport(1280, 820);
    await browser.evaluate(
      'window.fixture.run("ide.workbench.rightPanel.toggle", { enabled: true })',
    );
    await waitFor(browser, `${exists(filesRight)} && ${exists(lastRight)}`);
    expect(await browser.evaluate(precedes(lastRight, filesRight))).toBe(true);
    stored = await browser.evaluate('JSON.parse(sessionStorage.getItem("order-fixture"))');
    expect(stored["sidebar-layout:sidebar-test"]).toContain("right:files");
    expect(stored["sidebar-layout:sidebar-test"]).toContain("right:last-test");
    expect(browser.errors.filter((error) => "exception" in error)).toEqual([]);
  },
);
