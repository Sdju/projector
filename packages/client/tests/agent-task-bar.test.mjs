import { expect, test } from "vite-plus/test";
import { readFile, writeFile } from "node:fs/promises";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

test.concurrent(
  "dozens of tasks stay in a scrolling list with the finished ones folded away",
  { skip: !chromium, timeout: 60000, retry: 2 },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-task-bar.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({ pages: { "/bar": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/bar"));
    await browser.viewport(900, 700);
    const settle = () =>
      browser.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
    await settle();
    const rows = (scope) => browser.evaluate(`document.querySelectorAll("${scope} li").length`);
    const summary = () => browser.evaluate('document.querySelector(".bar-summary").textContent');

    // Something runs: the bar is open and shows what runs and what failed, not the 22 done ones.
    expect(await summary()).toContain("Выполняется в фоне: 2");
    expect(await summary()).toContain("ошибок: 1");
    expect(await rows(".task-bar > .scroll > .list")).toBe(3);
    // The row names the model that works inside the task.
    expect(
      await browser.evaluate(
        '[...document.querySelectorAll(".task-bar .list .run, .task-bar .list .note")].some((node) => node.textContent.includes("модель: test-model"))',
      ),
    ).toBe(true);
    expect(await browser.evaluate('document.querySelector(".finished").open')).toBe(false);

    // Opening the task shows who worked on it: its agent, its model and its calls.
    await browser.evaluate("window.fixture.showProjectorTask()");
    await settle();
    expect(
      await browser.evaluate('document.querySelector(".task-view .meta").textContent'),
    ).toContain("Projector task · модель: test-model");
    // The call itself names the task, its agent and its model in the work block.
    await browser.click(".work-summary");
    await settle();
    expect(
      await browser.evaluate('document.querySelector(".activity .tool-hint").textContent'),
    ).toContain("Projector task · модель: test-model");

    // Even fully opened, the list is capped and scrolls instead of covering the conversation.
    await browser.click(".finished-summary");
    await settle();
    expect(await rows(".finished")).toBe(22);
    const box = await browser.evaluate(
      '(() => { const s = document.querySelector(".scroll"); return [s.clientHeight, s.scrollHeight]; })()',
    );
    expect(box[0]).toBeLessThanOrEqual(320);
    expect(box[1]).toBeGreaterThan(box[0]);
    if (process.env.TASK_BAR_SHOT) {
      const shot = await browser.call("Page.captureScreenshot", { format: "png" });
      await writeFile(process.env.TASK_BAR_SHOT, shot.data, "base64");
    }

    // Nothing runs any more: the finished ones become the list itself.
    await browser.evaluate("window.fixture.settle()");
    await settle();
    expect(await summary()).toContain("Задачи: 25");
    expect(browser.errors).toEqual([]);
  },
);

test.concurrent(
  "long commands fit the activity, task list and task view on narrow screens",
  { skip: !chromium, timeout: 60000, retry: 2 },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-task-bar.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({ pages: { "/bar": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/bar"));
    await browser.evaluate("window.fixture.longCommands()");
    const settle = () => browser.evaluate("new Promise(resolve => requestAnimationFrame(resolve))");
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };
    // On a phone the work block is a sheet: wait for that mode instead of racing the media query.
    const openWork = async () => {
      if (await browser.evaluate('Boolean(document.querySelector(".work[data-compact]"))')) {
        if (!(await browser.evaluate('Boolean(document.querySelector(".island"))')))
          await browser.click(".work-summary");
        await wait('Boolean(document.querySelector(".island"))');
      } else if (!(await browser.evaluate('document.querySelector(".work")?.open'))) {
        await browser.click(".work-summary");
        await wait('Boolean(document.querySelector(".work[open]"))');
      }
      await settle();
    };
    const geometry = () =>
      browser.evaluate(`(() => {
    const summary = document.querySelector('.work-summary');
    const page = document.documentElement;
    return { width: summary.clientWidth, height: summary.clientHeight, page: page.clientWidth, scroll: page.scrollWidth };
  })()`);
    for (const width of [900, 360]) {
      await browser.viewport(width, 700);
      await settle();
      await openWork();
      let box = await geometry();
      expect(box.scroll).toBeLessThanOrEqual(box.page);
      expect(box.height).toBeLessThan(50);
      await browser.evaluate("window.fixture.finishCommands()");
      await settle();
      box = await geometry();
      expect(box.scroll).toBeLessThanOrEqual(box.page);
      expect(box.height).toBeLessThan(50);
      expect(
        await browser.evaluate('Boolean(document.querySelector(".bar-summary .error-icon"))'),
      ).toBe(true);
      expect(
        await browser.evaluate('Boolean(document.querySelector(".bar-summary .done-icon"))'),
      ).toBe(false);
      if (!(await browser.evaluate('document.querySelector(".task-bar").open'))) {
        await browser.click(".bar-summary");
        await settle();
      }
      await openWork();
      await browser.click(".activity-summary");
      await browser.click(".activity-list .tool > summary");
      await settle();
      await wait('Boolean(document.querySelector(".activity-list .code"))');
      expect(
        await browser.evaluate(
          "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
        ),
      ).toBe(true);
      expect(
        await browser.evaluate('document.querySelector(".activity-list .code").textContent'),
      ).toContain("unbroken_argument_");
      await browser.click(".activity-summary");
      // The sheet covers the dock: close it before reaching the task list behind it.
      if (await browser.evaluate('Boolean(document.querySelector(".island"))')) {
        await browser.click(".work-sheet-title");
        await wait('!document.querySelector(".island")');
      }
      await browser.click(".task-bar .row");
      await settle();
      await wait('Boolean(document.querySelector(".task-view .code"))');
      expect(
        await browser.evaluate('document.querySelector(".task-view .code").textContent'),
      ).toContain("unbroken_argument_");
      expect(
        await browser.evaluate(
          "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
        ),
      ).toBe(true);
      await browser.click(".task-view .head button");
      await browser.evaluate("window.fixture.longCommands()");
    }
    expect(browser.errors).toEqual([]);
  },
);
