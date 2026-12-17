import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<link rel="icon" href="data:," />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<div id="fixture" style="padding: 24px; max-width: 760px"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h, ref } from "vue";
  import AgentMarkdown from "/packages/client/modules/agent-turns/ui/AgentMarkdown.vue";
  const copied = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (value) => copied.push(value) },
  });
  const text = ref("");
  const app = createApp({ setup: () => () => h(AgentMarkdown, { text: text.value }) });
  app.mount("#fixture");
  window.fixture = {
    ready: true,
    copied,
    set(value) {
      text.value = value;
    },
  };
</script>`;

test.concurrent(
  "a code block in an agent answer copies its source",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/code-copy": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/code-copy"));
    await browser.viewport(900, 700);
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };
    await wait("!!window.fixture?.ready");

    const sample = [
      "Код:",
      "",
      "```ts",
      "const answer = 42;",
      "```",
      "",
      "    const indented = true;",
      "",
      "```mermaid",
      "graph TD; A-->B",
      "```",
      "",
      "Готово.",
    ].join("\n");
    await browser.evaluate(`window.fixture.set(${JSON.stringify(sample)})`);
    await wait('document.querySelectorAll(".md-code-copy").length === 2');

    const before = await browser.evaluate(`(() => {
      const buttons = [...document.querySelectorAll(".md-code-copy")];
      const first = buttons[0];
      const pre = first.closest(".md-code").querySelector("pre");
      return {
        count: buttons.length,
        hasIcon: !!first.querySelector("svg.projector-icon"),
        label: first.getAttribute("aria-label"),
        title: first.getAttribute("title"),
        source: pre.querySelector("code").textContent,
        paddingRight: parseFloat(getComputedStyle(pre).paddingRight),
        opacity: getComputedStyle(first).opacity,
      };
    })()`);
    expect(before.count).toBe(2);
    expect(before.hasIcon).toBe(true);
    expect(before.label).toBe("Копировать код");
    expect(before.title).toBe("Копировать код");
    expect(before.source).toBe("const answer = 42;\n");
    expect(before.paddingRight).toBeGreaterThanOrEqual(40);
    expect(Number(before.opacity)).toBe(0);

    const hoverPoint = await browser.evaluate(`(() => {
      const r = document.querySelector(".md-code").getBoundingClientRect();
      return { x: r.x + 12, y: r.y + 12 };
    })()`);
    await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...hoverPoint });
    await wait('Number(getComputedStyle(document.querySelector(".md-code-copy")).opacity) === 1');
    expect(
      Number(
        await browser.evaluate('getComputedStyle(document.querySelector(".md-code-copy")).opacity'),
      ),
    ).toBe(1);

    await browser.evaluate('document.querySelector(".md-code-copy").click()');
    await wait("window.fixture.copied.length === 1");
    expect(await browser.evaluate("window.fixture.copied[0]")).toBe("const answer = 42;");

    const after = await browser.evaluate(`(() => {
      const button = document.querySelector(".md-code-copy");
      return {
        copied: button.classList.contains("copied"),
        hasIcon: !!button.querySelector("svg.projector-icon"),
        label: button.getAttribute("aria-label"),
        title: button.getAttribute("title"),
      };
    })()`);
    expect(after).toEqual({
      copied: true,
      hasIcon: true,
      label: "Код скопирован",
      title: "Скопировано",
    });

    await browser.evaluate('document.querySelectorAll(".md-code-copy")[1].click()');
    await wait("window.fixture.copied.length === 2");
    expect(await browser.evaluate("window.fixture.copied[1]")).toBe("const indented = true;");
  },
);
