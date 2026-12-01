import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<link rel="icon" href="data:," />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<div id="fixture"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h } from "vue";
  import AgentTrajectoryPanel from "/packages/client/modules/agent-trajectory/ui/AgentTrajectoryPanel.vue";
  import { trajectoryFromTurns } from "/packages/client/modules/agent-trajectory/model/trajectory.ts";

  const turns = [
    {
      id: "u1",
      role: "user",
      text: "Проверь сборку",
      at: Date.now() - 20_000,
      tools: [],
    },
    {
      id: "a1",
      role: "assistant",
      text: "Сначала посмотрю.",
      at: Date.now() - 18_000,
      tools: [
        {
          id: "t1",
          name: "bash",
          status: "done",
          input: JSON.stringify({ command: "vp test" }),
          detail: "ok",
          startedAt: Date.now() - 17_000,
          endedAt: Date.now() - 15_000,
        },
      ],
      parts: [
        { type: "thought", text: "Надо запустить тесты." },
        { type: "tool", id: "t1" },
        { type: "text", text: "Сначала посмотрю." },
      ],
      usage: { input: 100, output: 20, cacheRead: 50, cacheWrite: 0, cost: 0.01 },
      context: { used: 1000, size: 8000, model: "deepseek" },
    },
  ];
  const data = trajectoryFromTurns(turns);
  const selected = [];
  const app = createApp({
    setup: () => () =>
      h("div", { style: "display:flex; height:720px; width:1000px" }, [
        h(AgentTrajectoryPanel, {
          data,
          "onUpdate:selected": (id) => selected.push(id),
        }),
      ]),
  });
  app.mount("#fixture");
  window.fixture = { ready: true, selected, data };
</script>`;

test.concurrent(
  "the trajectory panel works from current chat turns and inspects a call",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/trajectory": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/trajectory"));
    await browser.viewport(1100, 900);
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };

    await wait('document.querySelector(".panel .record") !== null');
    expect(await browser.evaluate('document.querySelectorAll(".panel .span").length')).toBe(4);
    expect(
      await browser.evaluate(
        '[...document.querySelectorAll(".panel .kind")].map((item) => item.textContent.trim()).slice(0, 4)',
      ),
    ).toEqual(["вы", "мысль", "вызов", "агент"]);

    // The tool row opens the shared tool inspector, not a reduced copy of it.
    await browser.click('.panel [data-record-id="tool:t1"]');
    await wait('document.querySelector(".panel .inspector") !== null');
    expect(
      await browser.evaluate('document.querySelector(".panel .inspector .tool") !== null'),
    ).toBe(true);
    expect(
      await browser.evaluate('document.querySelector(".panel .inspector").textContent'),
    ).not.toContain("t1");
    expect(
      await browser.evaluate('document.querySelector(".panel .inspector .raw") === null'),
    ).toBe(true);
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .record.selected").length'),
    ).toBe(1);
    expect(await browser.evaluate("window.fixture.selected.length")).toBe(1);

    // A turn folds its rows and keeps its header.
    const before = await browser.evaluate('document.querySelectorAll(".panel .record").length');
    await browser.click(".panel .turn");
    await wait('document.querySelector(".panel .turn")?.getAttribute("aria-expanded") === "false"');
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .record").length'),
    ).toBeLessThan(before);

    // Recorded tool times switch the overview from equal widths to relative widths.
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .scale button")[1].disabled'),
    ).toBe(false);
    await browser.click(".panel .scale button:nth-child(2)");
    expect(
      await browser.evaluate(
        'document.querySelectorAll(".panel .scale button")[1].getAttribute("aria-pressed")',
      ),
    ).toBe("true");

    // The panel reports what it cannot show yet instead of leaving a silent gap.
    expect(await browser.evaluate('document.body.textContent.includes("TTFT")')).toBe(true);

    // Ruler ticks are rendered on the timeline.
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .ruler .tick").length'),
    ).toBeGreaterThan(0);

    // Zooming in reveals the minimap navigator and updates the zoom readout; reset restores 100%.
    expect(await browser.evaluate('document.querySelector(".panel .minimap") === null')).toBe(true);
    await browser.click('.panel button[aria-label="Приблизить таймлайн"]');
    await wait('document.querySelector(".panel .minimap") !== null');
    expect(
      await browser.evaluate('document.querySelector(".panel .zoom-value").textContent.trim()'),
    ).not.toBe("100%");
    await browser.click('.panel button[aria-label="Сбросить масштаб таймлайна"]');
    await wait('document.querySelector(".panel .minimap") === null');
    expect(
      await browser.evaluate('document.querySelector(".panel .zoom-value").textContent.trim()'),
    ).toBe("100%");

    // Wheel zoom on the track zooms in around the cursor.
    await browser.evaluate(`(() => {
      const track = document.querySelector(".panel .track");
      const rect = track.getBoundingClientRect();
      track.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaY: -180,
        clientX: rect.left + rect.width * 0.4,
        clientY: rect.top + rect.height * 0.5,
      }));
    })()`);
    await wait('document.querySelector(".panel .minimap") !== null');

    // Timeline height can be resized via its resize handle.
    const initialPlotHeight = await browser.evaluate(
      'document.querySelector(".panel .plot").getBoundingClientRect().height',
    );
    await browser.evaluate(`(() => {
      const handle = document.querySelector(".panel .overview-resize");
      handle.focus();
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    })()`);
    await wait(
      `document.querySelector(".panel .plot").getBoundingClientRect().height > ${initialPlotHeight}`,
    );

    // Inspector width can be resized via its resize handle.
    const initialInspectorWidth = await browser.evaluate(
      'document.querySelector(".panel .inspector").getBoundingClientRect().width',
    );
    await browser.evaluate(`(() => {
      const handle = document.querySelector(".panel .inspector-resize");
      handle.focus();
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    })()`);
    await wait(
      `document.querySelector(".panel .inspector").getBoundingClientRect().width > ${initialInspectorWidth}`,
    );
  },
);

const largeHtml = `<!doctype html>
<link rel="icon" href="data:," />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<div id="fixture"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h } from "vue";
  import AgentTrajectoryPanel from "/packages/client/modules/agent-trajectory/ui/AgentTrajectoryPanel.vue";
  import { trajectoryDocumentFrom } from "/packages/client/modules/agent-trajectory/model/documents.ts";

  const kinds = ["user", "assistant", "tool"];
  const records = Array.from({ length: 2000 }, (_, i) => ({
    id: "r-" + i,
    kind: kinds[i % 3],
    turn: Math.floor(i / 4) + 1,
    title: "Шаг " + i,
    text: "Описание шага " + i,
    startedAt: 1_700_000_000_000 + i * 100,
    durationMs: 80,
  }));
  const doc = trajectoryDocumentFrom({ title: "Большая траектория", records });
  createApp({
    setup: () => () =>
      h("div", { style: "display:flex; height:700px; width:1000px" }, [
        h(AgentTrajectoryPanel, { data: doc.data, title: doc.title }),
      ]),
  }).mount("#fixture");
  window.fixture = { ready: true };
</script>`;

test.concurrent(
  "a large 2000-step trajectory uses canvas dense mode with decimated boundaries and switches to DOM on zoom",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/large": largeHtml } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/large"));
    await browser.viewport(1100, 800);
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };

    await wait('document.querySelector(".panel .track") !== null');
    // At 100% zoom with 2000 spans, the track uses canvas mode with 0 DOM .span nodes.
    expect(
      await browser.evaluate('document.querySelector(".panel .track").dataset.renderMode'),
    ).toBe("canvas");
    expect(await browser.evaluate('document.querySelectorAll(".panel .span").length')).toBe(0);
    expect(await browser.evaluate('document.querySelector(".panel .dense-canvas") !== null')).toBe(
      true,
    );
    // 500 turns are decimated on the ruler so DOM never gets flooded.
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .turn-chip").length'),
    ).toBeLessThan(40);

    // Zooming in deeply reduces visible spans below the threshold and switches cleanly to DOM mode.
    await browser.evaluate(`(() => {
      const track = document.querySelector(".panel .track");
      const rect = track.getBoundingClientRect();
      for (let i = 0; i < 8; i++) {
        track.dispatchEvent(new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaY: -400,
          clientX: rect.left + rect.width * 0.5,
          clientY: rect.top + rect.height * 0.5,
        }));
      }
    })()`);
    await wait('document.querySelector(".panel .track").dataset.renderMode === "dom"');
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .span").length'),
    ).toBeGreaterThan(0);
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .span").length'),
    ).toBeLessThanOrEqual(300);
    // Minimap renders via canvas with zero DOM mini-span nodes.
    expect(
      await browser.evaluate('document.querySelector(".panel .minimap-canvas") !== null'),
    ).toBe(true);
    expect(await browser.evaluate('document.querySelectorAll(".panel .mini-span").length')).toBe(0);

    // Dragging a range shows the filter toggle and auto-scrolls the virtualized ledger.
    await browser.evaluate(`(() => {
      const track = document.querySelector(".panel .track");
      const rect = track.getBoundingClientRect();
      track.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, cancelable: true, button: 0, pointerId: 1,
        clientX: rect.left + rect.width * 0.4, clientY: rect.top + rect.height * 0.5,
      }));
      track.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, cancelable: true, button: 0, pointerId: 1,
        clientX: rect.left + rect.width * 0.55, clientY: rect.top + rect.height * 0.5,
      }));
      track.dispatchEvent(new PointerEvent("pointerup", {
        bubbles: true, cancelable: true, button: 0, pointerId: 1,
        clientX: rect.left + rect.width * 0.55, clientY: rect.top + rect.height * 0.5,
      }));
    })()`);
    await wait('document.querySelector(".panel .range-bar button[aria-pressed]") !== null');
    await wait('document.querySelector(".panel .ledger").scrollTop > 0');

    // Enabling "Только в интервале" filters out non-matching rows so no dimmed records remain.
    await browser.click(".panel .range-bar button[aria-pressed]");
    await wait(
      'document.querySelector(".panel .range-bar button[aria-pressed]")?.getAttribute("aria-pressed") === "true"',
    );
    expect(await browser.evaluate('document.querySelectorAll(".panel .record.dim").length')).toBe(
      0,
    );
    expect(
      await browser.evaluate('document.querySelectorAll(".panel .record").length'),
    ).toBeGreaterThan(0);
    expect(browser.errors).toEqual([]);
  },
);
