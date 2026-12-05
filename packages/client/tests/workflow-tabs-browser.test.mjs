import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<html lang="ru">
<head>
  <link rel="icon" href="data:," />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>html,body{margin:0} .host{min-height:100vh} [hidden]{display:none!important}</style>
</head>
<body>
  <div id="run" class="host"></div>
  <div id="detail" class="host" hidden></div>
  <div id="slots" class="host" hidden></div>
  <script type="module">
    import "/packages/client/app/styles.css";
    import { createApp, nextTick, ref } from "vue";
    import { commandHostKey } from "/packages/client/common/utilities/commands.ts";
    import { createCommandService } from "/packages/core/modules/ide/index.ts";
    import WorkflowRunTab from "/packages/client/modules/workflows/ui/WorkflowRunTab.vue";
    import WorkflowDetailTab from "/packages/client/modules/workflows/ui/WorkflowDetailTab.vue";
    import WorkflowSlotsTab from "/packages/client/modules/workflows/ui/WorkflowSlotsTab.vue";

    window.EventSource = class { addEventListener() {} close() {} };
    const now = Date.now();
    const run = {
      id: "abcdef123456",
      workflowId: "builtin/review",
      workflowTitle: "Ревью изменений",
      projectId: "project",
      status: "needs-user",
      rev: 1,
      createdAt: now - 8000,
      startedAt: now - 7500,
      input: { repository: "projector", maxItems: 3 },
      steps: [
        {
          id: "collect", label: "Собрать изменения", kind: "shell", status: "done",
          startedAt: now - 7000, endedAt: now - 5700,
          input: { command: "git", args: ["diff", "--stat"] },
          output: { code: 0, stdout: "src/a.ts | 20 +++", stderr: "" }
        },
        {
          id: "generate", label: "Сформировать ревью", kind: "llm", status: "done",
          startedAt: now - 5600, endedAt: now - 5100,
          input: { role: "reviewer", prompt: "Последние коммиты\\n" + "x".repeat(9000) },
          output: { text: "Замечаний нет", model: "test-model" }
        },
        {
          id: "approve", label: "Подтвердить ревью", kind: "ask", status: "needs-user",
          startedAt: now - 5000, input: { prompt: "Продолжить ревью изменений?" }
        }
      ],
      pending: {
        stepId: "approve", prompt: "Продолжить ревью изменений?",
        placeholder: "Например: да", defaultValue: "да", createdAt: now - 5000
      }
    };
    const builtin = {
      id: "builtin/review", title: "Ревью изменений", description: "Проверяет diff и формирует замечания.",
      source: "builtin", trusted: true, forkable: true
    };
    const custom = {
      id: "user/custom-review", title: "Моё ревью", description: "Пользовательский сценарий.",
      source: "user", trusted: true
    };
    const catalog = {
      workflows: [builtin, custom],
      slots: [{ id: "review.diff", title: "Ревью diff", description: "Формирует замечания по рабочим изменениям.", builtinWorkflowId: "builtin/review" }],
      bindings: [{ slot: "review.diff", workflowId: "builtin/review" }]
    };
    const requests = [];
    const summary = () => [{
      id: run.id, workflowId: run.workflowId, workflowTitle: run.workflowTitle,
      status: run.status, rev: run.rev, createdAt: run.createdAt, startedAt: run.startedAt,
      endedAt: run.endedAt, stepCount: run.steps.length
    }];
    window.fetch = async (input, options = {}) => {
      const url = String(input);
      requests.push({ url, method: options.method || "GET", body: options.body });
      if (url.startsWith("/api/workflows/runs/") && url.endsWith("/answer")) {
        run.pending = undefined;
        run.status = "done";
        run.endedAt = now;
        run.steps[2] = { ...run.steps[2], status: "done", endedAt: now, output: "да" };
        run.output = { verdict: "approved", comments: [{ file: "src/a.ts", text: "Всё хорошо" }] };
        return Response.json({ run });
      }
      if (url === "/api/workflows/runs/abcdef123456") return Response.json({ run });
      if (url.startsWith("/api/workflows/runs")) return Response.json({ runs: summary() });
      if (url === "/api/workflows/slots") {
        const body = JSON.parse(options.body);
        catalog.bindings[0] = { slot: body.slot, workflowId: body.workflowId || "builtin/review", override: Boolean(body.workflowId) };
        return Response.json({ overrides: { [body.slot]: body.workflowId } });
      }
      if (url.startsWith("/api/workflows")) return Response.json(catalog);
      throw new Error("Unexpected request: " + url);
    };

    const commandService = createCommandService();
    const runApp = createApp(WorkflowRunTab, { projectId: "project", runId: run.id });
    runApp.provide(commandHostKey, {
      revision: ref(0),
      createScope: (id, context) => commandService.createScope(id, context),
      reportError: (error) => { throw error; }
    });
    runApp.mount("#run");
    createApp(WorkflowDetailTab, { projectId: "project", workflowId: builtin.id }).mount("#detail");
    createApp(WorkflowSlotsTab, { projectId: "project" }).mount("#slots");
    window.fixture = {
      ready: true,
      requests,
      async show(id) {
        for (const name of ["run", "detail", "slots"]) document.getElementById(name).hidden = name !== id;
        await nextTick();
      }
    };
  </script>
</body>
</html>`;

test(
  "workflow tabs explain node state, structure values and validate launch input",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async () => {
    const fixture = await createBrowserFixture({ pages: { "/__workflow_tabs": html } });
    const browser = await createChromium(fixture.directory);
    try {
      await browser.open(fixture.url("/__workflow_tabs"));
      await browser.viewport(1100, 1000);
      const wait = async (expression, ms = 8000) => {
        for (let waited = 0; waited < ms; waited += 50) {
          if (await browser.evaluate(expression)) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(await browser.evaluate(expression)).toBeTruthy();
      };
      const setControl = async (selector, value) => {
        await browser.evaluate(`(() => {
          const control = document.querySelector(${JSON.stringify(selector)});
          control.value = ${JSON.stringify(value)};
          control.dispatchEvent(new Event("input", { bubbles: true }));
          control.dispatchEvent(new Event("change", { bubbles: true }));
        })()`);
      };

      await wait(
        'document.querySelector("#run .wf-inspector h3")?.textContent === "Подтвердить ревью"',
      );
      expect(
        await browser.evaluate('document.querySelectorAll("#run .wf-graph-node").length'),
      ).toBe(3);
      expect(
        await browser.evaluate('document.querySelector("#run .wf-step-explanation").textContent'),
      ).toContain("Приостанавливает запуск до ответа");
      expect(
        await browser.evaluate('document.querySelector("#run .wf-io-empty").textContent'),
      ).toContain("Сначала ответьте на вопрос");
      expect(await browser.evaluate('document.querySelector("#run input")?.value')).toBe("да");

      await browser.click("#run .wf-graph-expand");
      await wait('document.querySelector("#run dialog[open] .workflow-graph-expanded") !== null');
      expect(
        await browser.evaluate('document.querySelectorAll("#run dialog .wf-graph-node").length'),
      ).toBe(3);
      expect(
        await browser.evaluate(
          'getComputedStyle(document.querySelector("#run dialog .image-canvas")).backgroundImage',
        ),
      ).toContain("radial-gradient");
      expect(
        await browser.evaluate(
          'getComputedStyle(document.querySelector("#run dialog .workflow-graph-expanded")).backgroundImage',
        ),
      ).toBe("none");
      await browser.click('#run dialog .wf-graph-node[data-step-id="generate"]');
      await wait(
        'document.querySelector("#run .wf-inspector h3")?.textContent === "Сформировать ревью"',
      );
      expect(
        await browser.evaluate(
          'document.querySelector(\'#run dialog .wf-graph-node[data-step-id="generate"]\').getAttribute("aria-pressed")',
        ),
      ).toBe("true");
      await browser.click("#run dialog .view-controls .btn");
      expect(
        await browser.evaluate(
          'document.querySelector("#run dialog .view-controls .zoom").textContent',
        ),
      ).toBe("100%");
      await browser.key("Escape");
      await wait('document.querySelector("#run dialog[open]") === null');

      await browser.click("#run .wf-ask-row .btn.solid");
      await wait('document.querySelector("#run .wf-final-result") !== null');
      expect(
        await browser.evaluate('document.querySelector("#run .wf-final-result").textContent'),
      ).toContain("verdict");
      expect(
        await browser.evaluate('document.querySelector("#run .wf-final-result").textContent'),
      ).toContain("approved");
      expect(
        await browser.evaluate(
          'window.fixture.requests.some((request) => request.url.endsWith("/answer") && JSON.parse(request.body).value === "да")',
        ),
      ).toBe(true);

      await browser.click('#run .wf-graph-node[data-step-id="generate"]');
      await wait(
        'document.querySelector("#run .wf-inspector h3")?.textContent === "Сформировать ревью"',
      );
      expect(
        await browser.evaluate(
          'document.querySelector("#run .wf-io-card .wf-data-title").textContent',
        ),
      ).toContain("Объект · 2");
      expect(
        await browser.evaluate(
          '[...document.querySelectorAll("#run .wf-io-card")[0].querySelectorAll(".wf-value-key")].map((item) => item.textContent)',
        ),
      ).toEqual(["role", "prompt"]);

      await browser.click("#run .wf-graph-node");
      await wait(
        'document.querySelector("#run .wf-inspector h3")?.textContent === "Собрать изменения"',
      );
      expect(
        await browser.evaluate('document.querySelector("#run .wf-inspector").textContent'),
      ).toContain("Команда shell");
      expect(
        await browser.evaluate('document.querySelector("#run .wf-inspector").textContent'),
      ).toContain("src/a.ts | 20 ++");
      const modeButtons = await browser.evaluate(
        '[...document.querySelectorAll("#run .wf-inspector .wf-io-card")][1].querySelectorAll(".wf-data-modes button")[1].click(); true',
      );
      expect(modeButtons).toBe(true);
      await wait('document.querySelector("#run .wf-inspector .wf-data-raw") !== null');
      expect(
        await browser.evaluate(
          'document.querySelector("#run .wf-inspector .wf-data-raw").textContent',
        ),
      ).toContain('"stdout"');

      await browser.evaluate('window.fixture.show("detail")');
      await setControl("#detail textarea", "{");
      await wait('document.querySelector("#detail .wf-input-error") !== null');
      expect(
        await browser.evaluate(
          'document.querySelector("#detail .wf-launch-footer .btn.solid").disabled',
        ),
      ).toBe(true);
      await setControl("#detail textarea", '{"topic":"UI"}');
      await browser.click("#detail .wf-launch-footer .btn:not(.solid)");
      expect(await browser.evaluate('document.querySelector("#detail textarea").value')).toBe(
        '{\n  "topic": "UI"\n}',
      );
      expect(
        await browser.evaluate('document.querySelector("#detail .wf-run-list").textContent'),
      ).toContain("3 нод");

      await browser.evaluate('window.fixture.show("slots")');
      expect(
        await browser.evaluate('document.querySelector("#slots .wf-active-workflow").textContent'),
      ).toContain("Ревью изменений");
      await setControl("#slots select", "user/custom-review");
      await wait(
        'document.querySelector("#slots .wf-active-workflow").textContent.includes("Моё ревью")',
      );
      expect(
        await browser.evaluate('document.querySelector("#slots .wf-slot-title").textContent'),
      ).toContain("Переопределён");

      await browser.evaluate('window.fixture.show("run")');
      await browser.viewport(560, 900);
      expect(
        await browser.evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
      ).toBe(true);
      await browser.click("#run .wf-graph-expand");
      await wait('document.querySelector("#run dialog[open]") !== null');
      const expanded = await browser.evaluate(`(() => {
        const rect = document.querySelector("#run dialog[open]").getBoundingClientRect();
        return { width: rect.width, height: rect.height, top: rect.top, left: rect.left };
      })()`);
      expect(expanded).toEqual({ width: 560, height: 900, top: 0, left: 0 });
      await browser.key("Escape");
      await wait('document.querySelector("#run dialog[open]") === null');
      expect(browser.errors).toEqual([]);
    } finally {
      await browser.close();
      await fixture.close();
    }
  },
);
