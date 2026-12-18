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
  <div id="launch" class="host" hidden></div>
  <div id="slots" class="host" hidden></div>
  <script type="module">
    import "/packages/client/app/styles.css";
    import { createApp, nextTick, ref } from "vue";
    import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
    import { createCommandService } from "/packages/core/modules/ide/index.ts";
    import WorkflowRunTab from "/packages/client/modules/workflows/ui/WorkflowRunTab.vue";
    import WorkflowDetailTab from "/packages/client/modules/workflows/ui/WorkflowDetailTab.vue";
    import WorkflowSlotsTab from "/packages/client/modules/workflows/ui/WorkflowSlotsTab.vue";
    import WorkflowsAside from "/packages/client/modules/workflows/ui/WorkflowsAside.vue";

    import { registerClientAgent } from "/packages/client/modules/agents-integration/catalog/index.ts";
    registerClientAgent({backend:"test-agent", title:"Test Agent"});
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
      source: "builtin", trusted: true, forkable: true,
      inputSchema: {
        type: "object",
        properties: {
          topic: { type: "string", title: "Тема", description: "Подробная подсказка под полем, которая занимает несколько строк и не должна смещать соседний список.", default: "Код" },
          depth: { type: "string", enum: ["fast", "deep"], default: "deep" },
          options: {
            type: "object", required: ["limit"],
            properties: {
              limit: { type: "integer", minimum: 1, maximum: 5, default: 3 },
              confirm: { type: "boolean", default: false },
              optional: { type: "string" }
            }
          },
          executor: { type: "string", "x-projector-options": "agent", default: "" },
          persona: { type: "string", "x-projector-options": "chat-role", default: "" },
          routing: { type: "string", "x-projector-options": "router", default: "" },
          focus: { type: "string", "x-projector-control": "textarea", default: "" },
          tags: { type: "array", items: { type: "string" }, default: ["UI"] }
        },
        required: ["options"]
      }
    };
    const custom = {
      id: "user/custom-review", title: "Моё ревью", description: "Пользовательский сценарий.",
      source: "user", trusted: true
    };
    const release = {
      id: "project/release", title: "Публикация версии", source: "project", trusted: true,
      launchForm: {
        submitLabel: "Запустить релиз",
        fields: [
          { name: "steps", label: "Этапы", type: "checks", options: ["CI", "npm"], initial: ["CI", "npm"] },
          { name: "bump", label: "Версия", type: "segmented", options: ["патч", "минор"], initial: "минор" },
          { name: "backend", label: "Исполнитель", type: "select", options: ["claude-code", "codex"], initial: "claude-code" },
          { name: "maxCiIterations", label: "Попытки", type: "number", initial: 3, min: 1, max: 5, step: 1 },
          { name: "comment", label: "Комментарий", type: "textarea", initial: "" }
        ]
      }
    };
    const catalog = {
      workflows: [builtin, custom, release],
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
      if (url === "/api/agent/roles") return Response.json({roles:[{id:"service", kind:"service", name:"Service"}]});
      if (url === "/api/agent/project-roles?projectId=project") return Response.json({trusted:true,roles:[{id:"reviewer", kind:"chat", name:"Ревьюер"}]});
      if (url === "/api/agent/routers") return Response.json({routers:[{id:"fast-route",name:"Быстрый"}]});
      if (url.startsWith("/api/workflows/runs/") && url.endsWith("/answer")) {
        run.pending = undefined;
        run.status = "done";
        run.endedAt = now;
        run.steps[2] = { ...run.steps[2], status: "done", endedAt: now, output: "да" };
        run.output = { verdict: "approved", comments: [{ file: "src/a.ts", text: "Всё хорошо" }] };
        return Response.json({ run });
      }
      if (url === "/api/workflows/runs/abcdef123456") return Response.json({ run });
      if (url === "/api/workflows/runs" && options.method === "POST") {
        if (JSON.parse(options.body).workflowId === builtin.id) {
          return Response.json({ run: { id: "review-run", workflowTitle: builtin.title } });
        }
        if (requests.filter((item) => item.method === "POST" && item.url === url && JSON.parse(item.body).workflowId === release.id).length === 1) {
          return Response.json({ error: "Повторите запуск" }, { status: 503 });
        }
        return Response.json({ run: { id: "release-run", workflowTitle: release.title } });
      }
      if (url.startsWith("/api/workflows/runs")) return Response.json({ runs: summary() });
      if (url === "/api/workflows/defaults") {
        const {workflowId,input}=JSON.parse(options.body);
        catalog.workflows.find(item=>item.id===workflowId).savedInput=input ?? undefined;
        return Response.json({ok:true});
      }
      if (url === "/api/workflows/slots") {
        const body = JSON.parse(options.body);
        catalog.bindings[0] = { slot: body.slot, workflowId: body.workflowId || "builtin/review", override: Boolean(body.workflowId) };
        return Response.json({ overrides: { [body.slot]: body.workflowId } });
      }
      if (url.startsWith("/api/workflows")) return Response.json(catalog);
      throw new Error("Unexpected request: " + url);
    };

    const commandService = createCommandService();
    const commandHost = {
      revision: ref(0),
      createScope: (id, context) => commandService.createScope(id, context),
      reportError: (error) => { throw error; }
    };
    const mount = (component, props, target) =>
      createApp(component, { projectId: "project", ...props }).provide(commandHostKey, commandHost).mount(target);
    mount(WorkflowRunTab, { runId: run.id }, "#run");
    mount(WorkflowDetailTab, {
      workflowId: builtin.id,
      onOpenRun(runId) { window.fixture.openedRun = runId; }
    }, "#detail");
    mount(WorkflowSlotsTab, {}, "#slots");
    document.getElementById("launch").innerHTML = '<div id="launch-list"></div><div id="launch-detail"></div>';
    mount(WorkflowsAside, {
      onOpenWorkflow(workflowId) {
        window.fixture.openedWorkflow = workflowId;
        mount(WorkflowDetailTab, {
          workflowId,
          onOpenRun(runId) { window.fixture.openedRun = runId; }
        }, "#launch-detail");
      }
    }, "#launch-list");
    window.fixture = {
      ready: true,
      requests,
      async show(id) {
        for (const name of ["run", "detail", "slots", "launch"]) document.getElementById(name).hidden = name !== id;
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
        await browser.evaluate(
          'document.querySelector("#run .wf-graph.is-viewport .image-canvas") !== null',
        ),
      ).toBe(true);
      expect(
        await browser.evaluate(
          'document.querySelector("#run .wf-graph.is-viewport .view-controls .zoom")?.textContent',
        ),
      ).toMatch(/%/);
      expect(
        await browser.evaluate(
          'document.querySelector("#run .wf-tab-actions")?.textContent.includes("Повторить последний этап")',
        ),
      ).toBe(false);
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
      await browser.viewport(964, 900);
      const fieldLayout = () =>
        browser.evaluate(`(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect();
        const topic = box('#detail input[name=topic]');
        const depth = box('#detail select[name=depth]');
        return { sameRow: Math.abs(topic.top - depth.top) < 1, topicLeft: topic.left < depth.left, equalHeight: topic.height === depth.height };
      })()`);
      expect(await fieldLayout()).toEqual({ sameRow: true, topicLeft: true, equalHeight: true });
      expect(
        await browser.evaluate(`(() => {
        const area = document.querySelector("#detail textarea[name=focus]");
        const grid = area.closest(".schema-root");
        return area.offsetWidth === grid.clientWidth && area.offsetHeight > document.querySelector("#detail input[name=topic]").offsetHeight * 2;
      })()`),
      ).toBe(true);
      await browser.viewport(390, 900);
      expect(await fieldLayout()).toEqual({ sameRow: false, topicLeft: false, equalHeight: true });
      expect(
        await browser.evaluate('document.querySelector("#detail input[name=topic]").value'),
      ).toBe("Код");
      expect(
        await browser.evaluate('document.querySelector("#detail input[name=optional]")'),
      ).toBeNull();
      await browser.click("#detail .workflow-schema-toggle");
      expect(
        await browser.evaluate(
          'document.querySelector("#detail .workflow-schema-toggle").getAttribute("aria-expanded")',
        ),
      ).toBe("true");
      expect(
        await browser.evaluate(
          'document.querySelector("#detail .workflow-schema-source").textContent',
        ),
      ).toContain('"maximum": 5');
      expect(
        await browser.evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
      ).toBe(true);
      await browser.click("#detail .workflow-schema-toggle");
      await wait('document.querySelector("#detail select[name=persona]")?.options.length === 2');
      expect(
        await browser.evaluate(
          'document.querySelector("#detail select[name=persona]").options[1].textContent.trim()',
        ),
      ).toBe("Ревьюер");
      await setControl("#detail select[name=persona]", "reviewer");
      await setControl("#detail select[name=executor]", "test-agent");
      await setControl("#detail select[name=routing]", "fast-route");
      await setControl("#detail input[name=topic]", "Новая тема");
      await setControl("#detail select[name=depth]", "0");
      await browser.click("#detail .wf-defaults-save");
      await wait('document.querySelector("#detail .wf-defaults-reset") !== null');
      expect(
        await browser.evaluate('document.querySelector("#detail select[name=executor]").value'),
      ).toBe("test-agent");
      await browser.click("#detail .wf-defaults-reset");
      await wait('document.querySelector("#detail select[name=executor]")?.value === ""');
      await setControl("#detail select[name=persona]", "reviewer");
      await setControl("#detail select[name=executor]", "test-agent");
      await setControl("#detail select[name=routing]", "fast-route");
      await setControl("#detail input[name=topic]", "Новая тема");
      await setControl("#detail select[name=depth]", "0");
      await setControl("#detail input[name=limit]", "9");
      await browser.click("#detail button[type=submit]");
      const sent = (workflowId) =>
        browser.evaluate(`window.fixture.requests
        .filter((request) => request.url === "/api/workflows/runs" && request.method === "POST")
        .map((request) => JSON.parse(request.body)).filter((request) => request.workflowId === ${JSON.stringify(workflowId)})`);
      expect(await sent("builtin/review")).toEqual([]);
      await setControl("#detail textarea[name=focus]", "Первая строка\nВторая строка");
      await setControl("#detail input[name=limit]", "4");
      await browser.click("#detail input[name=confirm]");
      await browser.click("#detail .schema-add");
      await setControl('#detail input[name="2"]', "backend");
      await browser.click('#detail button[title="Удалить элемент 1"]');
      await browser.click("#detail .workflow-mode-toggle");
      expect(
        await browser.evaluate(
          'document.querySelector("#detail .workflow-mode-toggle").getAttribute("aria-pressed")',
        ),
      ).toBe("true");
      const editedInput = {
        topic: "Новая тема",
        focus: "Первая строка\nВторая строка",
        executor: "test-agent",
        persona: "reviewer",
        routing: "fast-route",
        depth: "fast",
        options: { limit: 4, confirm: true },
        tags: ["backend"],
      };
      expect(
        JSON.parse(await browser.evaluate('document.querySelector("#detail textarea").value')),
      ).toEqual(editedInput);
      await setControl("#detail textarea", "{");
      await browser.click("#detail button[type=submit]");
      await wait('document.querySelector("#detail .wf-input-error")?.textContent.includes("JSON")');
      expect(await sent("builtin/review")).toEqual([]);
      const reviewedInput = {
        ...editedInput,
        options: { ...editedInput.options, optional: "ручной ввод" },
      };
      await setControl("#detail textarea", JSON.stringify(reviewedInput));
      await browser.click("#detail .workflow-mode-toggle");
      expect(
        await browser.evaluate('document.querySelector("#detail input[name=optional]").value'),
      ).toBe("ручной ввод");
      await browser.click("#detail button[type=submit]");
      await wait('window.fixture.openedRun === "review-run"');
      expect(await sent("builtin/review")).toEqual([
        { workflowId: "builtin/review", projectId: "project", input: reviewedInput },
      ]);
      expect(
        await browser.evaluate('document.querySelector("#detail .wf-run-list").textContent'),
      ).toContain("3 нод");

      await browser.evaluate('window.fixture.show("launch")');
      await browser.viewport(390, 900);
      await browser.click('#launch-list button[aria-label="Параметры запуска: Публикация версии"]');
      await wait('document.querySelector("#launch-detail textarea[name=comment]") !== null');
      expect(await browser.evaluate("window.fixture.openedWorkflow")).toBe("project/release");
      expect(await sent("project/release")).toEqual([]);
      expect(
        await browser.evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
      ).toBe(true);
      await browser.click("#launch-detail input[value=npm]");
      await browser.click("#launch-detail [aria-pressed=false]");
      await setControl("#launch-detail select", "codex");
      await browser.click("#launch-detail .wf-defaults-save");
      await wait('document.querySelector("#launch-detail .wf-defaults-reset") !== null');
      expect(await browser.evaluate('document.querySelector("#launch-detail select").value')).toBe(
        "codex",
      );
      await setControl("#launch-detail input[type=number]", "4");
      await setControl("#launch-detail textarea", "Сначала CI");
      await browser.click("#launch-detail button[type=submit]");
      await wait(
        'document.querySelector("#launch-detail [role=alert]")?.textContent === "Повторите запуск"',
      );
      await browser.click("#launch-detail button[type=submit]");
      await wait('window.fixture.openedRun === "release-run"');
      const launchRequest = {
        useDefaults: false,
        workflowId: "project/release",
        projectId: "project",
        input: {
          steps: ["CI"],
          bump: "патч",
          backend: "codex",
          maxCiIterations: 4,
          comment: "Сначала CI",
        },
      };
      expect(await sent("project/release")).toEqual([launchRequest, launchRequest]);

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
