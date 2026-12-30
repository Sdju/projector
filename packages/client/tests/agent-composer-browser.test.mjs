import { expect, test } from "vite-plus/test";
import { readFile } from "node:fs/promises";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

test.concurrent(
  "the composer form folds from its own top-right button",
  { skip: !chromium, timeout: 30000, retry: 1 },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-composer.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({ pages: { "/composer": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/composer"));
    await browser.viewport(620, 600);
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };

    // The form took the place of the text field, and the fold sits in its top-right corner.
    await wait('document.querySelector(".composer-form .form-fold") !== null');
    const composerSurface = () =>
      browser.evaluate('getComputedStyle(document.querySelector(".composer")).backgroundColor');
    expect(await composerSurface()).toBe("rgb(23, 23, 22)");
    await browser.evaluate("document.documentElement.dataset.themeEffects = ''");
    expect(await composerSurface()).toMatch(/\/\s*0\.38\)/);
    const box = await browser.evaluate(`(() => {
      const fold = document.querySelector(".composer-form .form-fold").getBoundingClientRect();
      const form = document.querySelector(".composer-form").getBoundingClientRect();
      return {
        rightInset: form.right - fold.right,
        topInset: fold.top - form.top,
        width: fold.width,
        height: fold.height,
      };
    })()`);
    expect(box.rightInset).toBeLessThan(20);
    expect(box.topInset).toBeLessThan(20);
    expect(box.width).toBeLessThan(60);
    expect(box.height).toBeLessThan(60);

    // Folding returns the text field; it must not submit the form.
    await browser.click(".composer-form .form-fold");
    await wait(
      'document.querySelector(".composer-form") === null && !document.querySelector(".composer").classList.contains("form-mode")',
    );
    expect(await browser.evaluate("window.fixture.submitted.length")).toBe(0);
    expect(
      await browser.evaluate('document.querySelector(".composer").classList.contains("form-mode")'),
    ).toBe(false);

    // The icon in the footer brings the same form back with its values.
    await browser.click(".composer-footer .form-toggle");
    await wait('document.querySelector(".composer-form .form-fold") !== null');
    expect(await browser.evaluate('document.querySelector(".composer-form").innerText')).toContain(
      "Заметка",
    );
    expect(await browser.evaluate("window.fixture.submitted.length")).toBe(0);
    expect(browser.errors).toEqual([]);
  },
);

test.concurrent(
  "the first @ option opens the attachment picker by keyboard and mouse",
  { skip: !chromium, timeout: 30000, retry: 1 },
  async ({ onTestFinished }) => {
    const html = await readFile(
      new URL("../../../tests/fixtures/agent-composer.html", import.meta.url),
      "utf8",
    );
    const fixture = await createBrowserFixture({
      pages: { "/composer": html.replace("            form,\n", "") },
    });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/composer"));
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };

    await wait('document.querySelector(".cm-content") !== null');
    await browser.evaluate('document.querySelector("#fixture").style.paddingTop = "180px"');
    const state = await browser.evaluate(`(() => {
      const picker = document.querySelector(".composer input[type=file]");
      window.fixture.picker = picker;
      picker.addEventListener("click", (event) => {
        event.preventDefault();
        window.fixture.pickerOpened = true;
      });
      return { hidden: picker.hidden, boxes: picker.getClientRects().length, multiple: picker.multiple };
    })()`);
    expect(state).toEqual({ hidden: true, boxes: 0, multiple: true });
    await browser.click(".cm-content");
    await browser.call("Input.insertText", { text: "Текст " });
    for (const method of ["keyboard", "mouse"]) {
      await browser.evaluate("window.fixture.pickerOpened = false");
      await browser.call("Input.insertText", { text: "@" });
      await wait(
        'document.querySelector(".suggestion.active .label")?.textContent === "Добавить вложение"',
      );
      if (method === "keyboard") await browser.key("Enter");
      else await browser.click(".suggestion");
      await wait("window.fixture.pickerOpened === true");
      expect(await browser.evaluate('document.querySelector(".cm-content").textContent')).toBe(
        "Текст ",
      );
    }
    await browser.evaluate(`(() => {
      const picker = window.fixture.picker;
      const data = new DataTransfer();
      data.items.add(new File(["selected contents"], "selected.txt", { type: "text/plain" }));
      picker.files = data.files;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await wait(
      'window.fixture.uploads.length === 1 && document.querySelector(".composer-chip") !== null',
    );
    expect(await browser.evaluate("window.fixture.uploads[0]")).toContain("selected.txt");
    expect(await browser.evaluate("window.fixture.picker.value")).toBe("");
    expect(
      await browser.evaluate(
        'window.fixture.warnings.filter((warning) => warning.includes("показана запасная"))',
      ),
    ).toEqual([]);
    expect(browser.errors).toEqual([]);
  },
);
