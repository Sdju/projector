import { expect, test } from "vite-plus/test";
import { readFile } from "node:fs/promises";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

test.concurrent(
  "sessions focus the first item, cancel rename before closing, and restore the trigger",
  {
    skip: !chromium,
    timeout: 60000,
    retry: 2,
  },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-sessions.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({ pages: { "/sessions": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/sessions"));
    // Focus moves and popups close after Vue's next tick; a frame boundary makes them observable.
    const settle = () =>
      browser.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
    const act = async (step) => {
      await step();
      await settle();
    };
    // Focus is moved by Vue after the next tick; poll frames until it lands instead of sampling once.
    const eventually = async (expression, expected) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        if ((await browser.evaluate(expression)) === expected) return;
        await settle();
      }
      expect(await browser.evaluate(expression)).toBe(expected);
    };
    for (const width of [1200, 390]) {
      await browser.viewport(width);
      await settle();
      await act(() => browser.click('[aria-label="История"]'));
      await eventually('document.activeElement.classList.contains("item")', true);
      await act(() => browser.click('[aria-label="Переименовать чат"]'));
      await eventually('document.activeElement.getAttribute("aria-label")', "Название чата");
      await browser.call("Input.insertText", { text: "Changed" });
      await act(() => browser.key("Escape"));
      expect(await browser.evaluate('Boolean(document.querySelector("[role=dialog]"))')).toBe(true);
      expect(await browser.evaluate("window.fixture.changes.length")).toBe(0);
      await act(() => browser.key("Escape"));
      expect(await browser.evaluate('Boolean(document.querySelector("[role=dialog]"))')).toBe(
        false,
      );
      await eventually('document.activeElement.getAttribute("aria-label")', "История");
    }
    await browser.evaluate("window.fixture.empty()");
    await act(() => browser.click('[aria-label="История"]'));
    await browser.evaluate("window.fixture.loaded()");
    await settle();
    await eventually('document.activeElement.classList.contains("item")', true);
    await act(() => browser.key("Escape"));
    await browser.evaluate("window.fixture.many()");
    await act(() => browser.viewport(1200));
    await act(() => browser.click('[aria-label="История"]'));
    await eventually('document.activeElement.getAttribute("aria-label")', "Найти чат");
    await act(() => browser.click("#outside"));
    await act(() => browser.viewport(390));
    await act(() => browser.click('[aria-label="История"]'));
    await eventually('document.activeElement.classList.contains("item")', true);
    expect(await browser.evaluate('Boolean(document.querySelector("[role=dialog]"))')).toBe(true);
    expect(
      await browser.evaluate(
        "getComputedStyle(document.querySelector('input[type=search]')).order",
      ),
    ).toBe("1");
    await act(() => browser.click('input[type="search"]'));
    await eventually('document.activeElement.getAttribute("aria-label")', "Найти чат");
    await browser.evaluate(
      "document.documentElement.style.setProperty('--app-viewport-height', `${Math.round(innerHeight * 0.55)}px`)",
    );
    await act(() => browser.evaluate("window.dispatchEvent(new Event('resize'))"));
    expect(await browser.evaluate('Boolean(document.querySelector("[role=dialog]"))')).toBe(true);
    expect(
      await browser.evaluate(
        "document.querySelector('[role=dialog]').getBoundingClientRect().bottom <= parseFloat(document.documentElement.style.getPropertyValue('--app-viewport-height'))",
      ),
    ).toBe(true);
    await browser.call("Input.insertText", { text: "Session 5" });
    await settle();
    expect(await browser.evaluate("document.querySelectorAll('.item').length")).toBe(1);
    expect(await browser.evaluate("document.querySelector('.item').textContent.trim()")).toBe(
      "Session 5",
    );
    await act(() => browser.click("#outside"));
    await browser.evaluate(
      "document.documentElement.style.removeProperty('--app-viewport-height')",
    );
    expect(await browser.evaluate('Boolean(document.querySelector("[role=dialog]"))')).toBe(false);
    expect(await browser.evaluate("document.activeElement.id")).toBe("outside");
    expect(browser.errors).toEqual([]);
  },
);
test.concurrent(
  "a chat and its native session are one row, not two",
  {
    skip: !chromium,
    timeout: 60000,
    retry: 2,
  },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-sessions.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({ pages: { "/sessions": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/sessions"));
    const settle = () =>
      browser.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
    await browser.evaluate("window.fixture.linked()");
    await settle();
    await browser.click('[aria-label="История"]');
    await settle();
    const titles = await browser.evaluate(
      "[...document.querySelectorAll('.item')].map(item => item.textContent.trim())",
    );
    // The session with a tab is shown once, under the chat's title (the user's words); a leftover
    // native row with the agent's auto-name is not a second chat.
    expect(titles.length).toBe(3);
    expect(titles[0]).toContain("Main tab");
    expect(titles.some((title) => title.includes("Main session"))).toBe(false);
    expect(titles.some((title) => title.includes("Tab without a session"))).toBe(true);
    expect(titles.some((title) => title.includes("Other session"))).toBe(true);

    await browser.evaluate("window.fixture.setUnavailable(true)");
    await settle();
    expect(await browser.evaluate("document.querySelector('.item').textContent")).toContain(
      "Агент недоступен",
    );
    await browser.evaluate("window.fixture.setUnavailable(false)");
    await settle();

    // The merged row opens its tab; a tab-only row does too; a session-only row continues the chat.
    await browser.evaluate("document.querySelectorAll('.item')[0].click()");
    await settle();
    expect(await browser.evaluate("window.fixture.opened")).toEqual([
      { chat: "chat-main", title: "Main tab" },
    ]);
    await browser.click('[aria-label="История"]');
    await settle();
    await browser.evaluate(
      "[...document.querySelectorAll('.item')].find(item => item.textContent.includes('Tab without a session')).click()",
    );
    await settle();
    expect(await browser.evaluate("window.fixture.opened[1]")).toEqual({
      chat: "chat-only",
      title: "Tab without a session",
    });
    // A row that is only a tab is deleted locally, without asking the agent to delete a session.
    await browser.click('[aria-label="История"]');
    await settle();
    const chatOnlyDelete =
      "[...document.querySelectorAll('.row')].find(row => row.textContent.includes('Tab without a session')).querySelector('.mini')";
    await browser.evaluate(`${chatOnlyDelete}.click()`);
    await settle();
    await browser.evaluate(`${chatOnlyDelete}.click()`);
    await settle();
    expect(await browser.evaluate("window.fixture.removedRecent")).toEqual(["chat-only"]);
    await browser.evaluate(
      "[...document.querySelectorAll('.item')].find(item => item.textContent.includes('Other session')).click()",
    );
    await settle();
    expect(await browser.evaluate("window.fixture.picks")).toEqual(["session-other"]);
    expect(browser.errors).toEqual([]);
  },
);
test.concurrent(
  "subagent branches stay folded under their chats and are found by search",
  {
    skip: !chromium,
    timeout: 60000,
    retry: 2,
  },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-sessions.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({ pages: { "/sessions": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/sessions"));
    const settle = () =>
      browser.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
    await browser.evaluate("window.fixture.branches()");
    await settle();
    await browser.click('[aria-label="История"]');
    await settle();
    expect(await browser.evaluate("document.querySelectorAll('.item').length")).toBe(3);
    expect(await browser.evaluate("Boolean(document.querySelector('.item.branch'))")).toBe(false);
    expect(
      await browser.evaluate("document.querySelector('.toggle').textContent.trim()"),
    ).toContain("Показать ветки субагентов · 2");
    await browser.click(".toggle");
    await settle();
    expect(await browser.evaluate("document.querySelectorAll('.item').length")).toBe(5);
    expect(await browser.evaluate("document.querySelectorAll('.item.branch').length")).toBe(2);
    expect(await browser.evaluate("document.querySelector('.item.branch').title")).toContain(
      "ветка субагента",
    );
    expect(await browser.evaluate("document.querySelector('.toggle').ariaExpanded")).toBe("true");
    // A branch past the folded list is still reachable through search, which opens the branches.
    await browser.click(".toggle");
    await settle();
    await browser.click("input[type=search]");
    await browser.call("Input.insertText", { text: "Audit" });
    await settle();
    expect(await browser.evaluate("document.querySelectorAll('.item').length")).toBe(1);
    expect(
      await browser.evaluate("document.querySelector('.item').classList.contains('branch')"),
    ).toBe(true);
    expect(await browser.evaluate("document.querySelector('.toggle').disabled")).toBe(true);
    expect(browser.errors).toEqual([]);
  },
);
