import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const models = [
  {
    id: "gpt-image-1",
    alias: "gpt-image-1",
    capability: "image.generate",
    providerId: "openai",
    providerName: "OpenAI",
    adapter: "custom",
  },
  {
    id: "whisper-1",
    alias: "whisper-1",
    title: "Whisper 1",
    capability: "speech.transcribe",
    providerId: "openai",
    providerName: "OpenAI",
    adapter: "custom",
    description: "Распознавание речи и перевод на английский.",
    input: ["audio"],
    output: ["text"],
    prices: [{ amount: 0.006, currency: "USD", unit: "minute" }],
    priceSource: "https://example.com/pricing",
    priceCheckedAt: "2026-11-23",
  },
  {
    id: "gpt-4o-mini-transcribe",
    alias: "gpt-4o-mini-transcribe",
    capability: "speech.transcribe",
    providerId: "openai",
    providerName: "OpenAI",
    adapter: "custom",
  },
];

const html = `<!doctype html>
<link rel="icon" href="data:," />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<div id="fixture"></div>
<script type="module">
  import "/packages/client/app/styles.css";
  import { createApp, h, provide, ref } from "vue";
  import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
  import AgentRoleSettings from "/packages/client/modules/agent-roles/ui/AgentRoleSettings.vue";

  const fixture = { saved: [], listen: [], commands: {} };
  const roles = [
    { id: "doctor", name: "Доктор", kind: "service", agent: "projector", selection: {}, inherited: true, builtin: true },
    { id: "lens", name: "Lens", kind: "service", agent: "projector", selection: {}, inherited: true, builtin: true },
    { id: "judge", name: "Судья", kind: "service", agent: "projector", selection: {}, inherited: true, builtin: true },
    {
      id: "listener",
      name: "Listener",
      kind: "service",
      agent: "projector",
      selection: {},
      media: { capability: "speech.transcribe" },
      inherited: true,
      builtin: true,
    },
  ];
  roles.push({ id: "commit-message", name: "Сообщение коммита", kind: "service", agent: "projector", selection: {}, inherited: true, builtin: true });
  const models = ${JSON.stringify(models)};
  let current = roles.map((item) => ({ ...item }));

  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("/api/agent/roles") && (init.method ?? "GET") === "GET")
      return { ok: true, json: async () => ({ roles: current, file: "/tmp/roles.json" }) };
    if (href.startsWith("/api/agent/controls"))
      return {
        ok: true,
        json: async () => ({ controls: [{ id: "provider", options: [{ value: "local:commit", name: "Commit model" }] }] }),
      };
    if (href.startsWith("/api/media/models"))
      return { ok: true, json: async () => ({ models }) };
    if (href === "/api/agent/listener") {
      fixture.listen.push(href);
      return {
        ok: true,
        json: async () => ({
          configured: true,
          providerId: "openai",
          providerName: "OpenAI",
          model: "whisper-1",
          capability: "speech.transcribe",
          auto: true,
          context: "",
        }),
      };
    }
    const roleId = href.split("/")[4];
    if (roleId && init.method === "PUT") {
      const body = JSON.parse(init.body);
      fixture.saved.push(body);
      current = current.map((item) =>
        item.id === roleId
          ? {
              ...item,
              selection: body.selection ?? {},
              prompt: body.prompt,
              language: body.language ?? item.language,
              inherited: !body.selection?.provider,
            }
          : item,
      );
      return { ok: true, json: async () => ({ roles: current, file: "/tmp/roles.json" }) };
    }
    if (href.endsWith("/reset") && init.method === "POST") {
      current = current.map((item) =>
        item.id === roleId ? { ...item, selection: {}, prompt: undefined, language: undefined, inherited: true } : item,
      );
      return { ok: true, json: async () => ({ roles: current, file: "/tmp/roles.json" }) };
    }
    return { ok: false, json: async () => ({ error: "нет маршрута: " + href }) };
  };

  const scope = {
    id: "roles",
    activate() {},
    registerCommand(command) {
      fixture.commands[command.id] = command;
      return () => {};
    },
    describe() {},
    executeCommand: async () => {},
    resolveKeybinding() {},
    dispose() {},
  };
  const host = {
    revision: ref(0),
    createScope: () => scope,
    reportError() {},
  };
  const app = createApp({
    setup() {
      provide(commandHostKey, host);
      return () => h(AgentRoleSettings);
    },
  });
  app.mount("#fixture");
  fixture.ready = true;
  window.fixture = fixture;
</script>`;

test.concurrent(
  "the Listener card offers only recognition models and saves its context",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/roles": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/roles"));
    await browser.viewport(900, 1400);
    const wait = async (expression, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (await browser.evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await browser.evaluate(expression)).toBeTruthy();
    };

    await wait('document.querySelectorAll("[data-role-list-id]").length === 5');
    await browser.click('[data-role-list-id="listener"]');
    await wait("document.querySelector('.role[data-role-id=\"listener\"]') !== null");
    // The card exists and its select holds only speech.transcribe models from the catalog.
    expect(
      await browser.evaluate(
        'document.querySelector(\'.role[data-role-id="listener"]\').querySelectorAll("optgroup option").length',
      ),
    ).toBe(2);
    expect(
      await browser.evaluate(
        '[...document.querySelectorAll(".role select")].some((select) => [...select.options].some((option) => option.value === "openai:gpt-image-1"))',
      ),
    ).toBe(false);
    expect(
      await browser.evaluate(
        'document.querySelector(\'.role[data-role-id="listener"]\').querySelector("textarea") !== null',
      ),
    ).toBe(true);
    expect(await browser.evaluate('document.body.textContent.includes("Whisper 1 — OpenAI")')).toBe(
      true,
    );
    // The card shows the model passport: what it is and what it costs.
    expect(
      await browser.evaluate(
        'document.body.textContent.includes("Распознавание речи и перевод на английский.")',
      ),
    ).toBe(true);
    expect(await browser.evaluate('document.body.textContent.includes("$0,006 / минута")')).toBe(
      true,
    );

    await browser.evaluate(`(() => {
      const card = [...document.querySelectorAll(".role")].find((item) => item.textContent.includes("Listener"));
      const select = card.querySelector("select");
      select.value = "openai:whisper-1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const language = card.querySelectorAll("select")[1];
      language.value = "ru";
      language.dispatchEvent(new Event("change", { bubbles: true }));
      const area = card.querySelector("textarea");
      area.value = "Projector, TypeScript";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      [...card.querySelectorAll("button")].find((button) => button.textContent.includes("Сохранить")).click();
    })()`);
    await wait("window.fixture.saved.length === 1");
    expect(await browser.evaluate("window.fixture.saved[0]")).toEqual({
      selection: { provider: "openai:whisper-1" },
      routerId: "",
      language: "ru",
      prompt: "Projector, TypeScript",
    });

    await browser.evaluate(`window.fixture.commands["ide.agent.roles.set"].run({
      role: "listener",
      provider: "openai:gpt-4o-mini-transcribe"
    })`);
    await wait("window.fixture.saved.length === 2");
    expect(await browser.evaluate('document.querySelectorAll(".role select")[1].value')).toBe("ru");
    expect(await browser.evaluate("window.fixture.saved[1]")).toEqual({
      selection: { provider: "openai:gpt-4o-mini-transcribe" },
      routerId: "",
      prompt: "Projector, TypeScript",
    });

    await browser.evaluate(`(() => {
      const card = [...document.querySelectorAll(".role")].find((item) => item.textContent.includes("Listener"));
      [...card.querySelectorAll("button")].find((button) => button.textContent.includes("Автоматически")).click();
    })()`);
    await wait("window.fixture.listen.length === 4");
    expect(await browser.evaluate('document.querySelectorAll(".role select")[1].value')).toBe("");
    expect(
      await browser.evaluate(
        '[...document.querySelectorAll(".role")].find((card) => card.textContent.includes("Listener")).querySelector("textarea").value',
      ),
    ).toBe("");
  },
);

test.concurrent(
  "the commit role offers a model and an editable default prompt and can reset both",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ expect, onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/roles": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/roles"));
    await browser.viewport(850, 1400);

    await expect
      .poll(() =>
        browser.evaluate(
          "document.querySelector('[data-role-list-id=\"commit-message\"]') !== null",
        ),
      )
      .toBe(true);
    await browser.click('[data-role-list-id="commit-message"]');

    const card = '[data-role-id="commit-message"]';
    const state = () =>
      browser.evaluate(`(() => {
        const card = document.querySelector(${JSON.stringify(card)});
        if (!card) return null;
        const select = card.querySelector("select");
        return {
          options: [...select.options].map((option) => option.textContent.trim()),
          provider: select.value,
          prompt: card.querySelector("textarea").value,
        };
      })()`);
    await expect
      .poll(async () => (await state())?.options)
      .toEqual(["Первая у активного провайдера", "Commit model"]);
    const initial = await state();
    expect(initial.prompt).toContain("сообщение коммита Git");

    await browser.evaluate(`document.querySelector(${JSON.stringify(card + " select")}).focus()`);
    await browser.key("ArrowDown");
    await browser.click(card + " textarea");
    await browser.call("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      modifiers: 2,
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
    });
    await browser.call("Input.insertText", { text: "Use Conventional Commits." });
    await browser.click(card + " button:first-of-type");
    await expect
      .poll(() => browser.evaluate("window.fixture.saved[0]"))
      .toEqual({
        selection: { provider: "local:commit" },
        routerId: "",
        prompt: "Use Conventional Commits.",
      });
    expect(await state()).toMatchObject({
      provider: "model:local:commit",
      prompt: "Use Conventional Commits.",
    });

    const reset = card + " button:last-of-type";
    await expect
      .poll(() => browser.evaluate(`document.querySelector(${JSON.stringify(reset)}).disabled`))
      .toBe(false);
    await browser.click(reset);
    await expect.poll(state).toEqual(initial);
  },
);
