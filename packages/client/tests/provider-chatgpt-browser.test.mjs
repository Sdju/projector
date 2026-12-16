import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><link rel="icon" href="data:,"><div id="app"></div><div id="controls"></div>
<script type="module">
import { createApp, h, ref } from 'vue';
import { ChatGptDetails } from '/packages/client/modules/provider-kinds/chatgpt/index.ts';
import { useProviders } from '/packages/client/modules/provider/index.ts';
import AgentControls from '/packages/client/modules/agent/modules/composer/ui/AgentControls.vue';
import { createCommandService } from '/packages/core/modules/ide/index.ts';
import { commandHostKey } from '/packages/client/common/utilities/commands.ts';
const sdk = createCommandService();
const store = useProviders();
const app = createApp({ render: () => h(ChatGptDetails, { provider: store.providers.value[0] }) });
app.provide(commandHostKey, { revision: ref(0), createScope: sdk.createScope });
const originalOpen = window.open.bind(window);
const originalFetch = window.fetch.bind(window);
const pending = Promise.withResolvers();
const fixture = { popups: [], requests: [], release: pending.resolve };
window.open = (...args) => {
  const popup = originalOpen(...args);
  fixture.popups.push(popup);
  return popup;
};
window.fetch = async (path, options) => {
  if (!path.startsWith('/api/providers')) return originalFetch(path, options);
  fixture.requests.push(path);
  if (path === '/api/providers/chatgpt/login') {
    await pending.promise;
    return Response.json({ id: 'attempt', url: 'about:blank#oauth', expiresAt: Date.now() + 30000 });
  }
  if (path === '/api/providers/chatgpt/cancel') {
    fixture.cancelled = JSON.parse(options.body).id;
    return Response.json({ ok: true });
  }
  if (path === '/api/providers/chatgpt/personal-access') {
    const access = (fixture.access ??= { lan: false, hub: false, activeHub: { url: 'https://hub.example.invalid', deviceId: 'desk' } });
    if (options.method === 'PUT') {
      const change = JSON.parse(options.body);
      fixture.accessChange = change;
      access[change.channel] = change.allowed;
    }
    return Response.json(access);
  }
  if (path === '/api/providers/chatgpt/background') {
    fixture.background = JSON.parse(options.body);
    return Response.json({ ok: true });
  }
  return Response.json({
    activeProviderId: 'fixture',
    providers: [{ id: 'fixture', kind: 'chatgpt', hasApiKey: true, configured: true }],
  });
};
await store.load();
app.mount('#app');
const current = ref('chatgpt');
const options = [
  {
    value: 'chatgpt',
    name: 'ChatGPT',
    usageLink: { label: 'План ChatGPT', url: 'https://chatgpt.com/settings/usage' },
  },
  { value: 'other', name: 'Other' },
];
createApp({
  render: () => h(AgentControls, {
    controls: [{ id: 'provider', category: 'model', name: 'Модель', current: current.value, options }],
    disabled: false,
  }),
}).mount('#controls');
fixture.selectOther = () => { current.value = 'other'; };
fixture.ready = true;
window.fixture = fixture;
</script>`;

test.skipIf(!chromium)(
  "cancelling a slow sign-in closes the popup and cancels the late server session",
  {
    timeout: 40_000,
  },
  async ({ onTestFinished }) => {
    const server = await createBrowserFixture({ pages: { "/chatgpt": html } });
    onTestFinished(() => server.close());
    const browser = await createChromium(server.directory);
    onTestFinished(() => browser.close());
    await browser.open(server.url("/chatgpt"));
    expect(await browser.evaluate("document.querySelector('#app').innerText")).toContain(
      "подтверждённый идентификатор и email",
    );
    expect(await browser.evaluate("document.querySelector('#app a').href")).toBe(
      "https://chatgpt.com/settings/usage",
    );
    expect(await browser.evaluate("document.querySelector('#app').innerText")).toContain(
      "может привести к блокировке",
    );
    await browser.click('#app input[name="hub"]');
    await expect
      .poll(() => browser.evaluate("fixture.accessChange"))
      .toEqual({
        channel: "hub",
        allowed: true,
        hubUrl: "https://hub.example.invalid",
        hubDeviceId: "desk",
      });
    await expect
      .poll(() => browser.evaluate("document.querySelector('input[name=hub]').checked"))
      .toBe(true);
    expect(await browser.evaluate("document.querySelector('input[name=lan]').checked")).toBe(false);
    const checkbox = "document.querySelector('#app input[type=checkbox]:not([name])')";
    expect(await browser.evaluate(`${checkbox}.checked`)).toBe(false);
    await browser.click("#app input[type=checkbox]:not([name])");
    await expect
      .poll(() => browser.evaluate("fixture.background"))
      .toEqual({ providerId: "fixture", allowed: true });
    await expect.poll(() => browser.evaluate(`!${checkbox}.disabled`)).toBe(true);
    await browser.click("#app input[type=checkbox]:not([name])");
    await expect.poll(() => browser.evaluate("fixture.background?.allowed")).toBe(false);
    await expect.poll(() => browser.evaluate(`!${checkbox}.disabled`)).toBe(true);
    expect(await browser.evaluate("document.querySelector('#controls a').href")).toBe(
      "https://chatgpt.com/settings/usage",
    );
    await browser.evaluate("fixture.selectOther()");
    await expect
      .poll(() => browser.evaluate("document.querySelector('#controls a') === null"))
      .toBe(true);
    await browser.click("#app button");
    await expect
      .poll(() => browser.evaluate("fixture.requests.includes('/api/providers/chatgpt/login')"))
      .toBe(true);
    expect(await browser.evaluate("document.querySelector('#app button').textContent.trim()")).toBe(
      "отменить",
    );
    await browser.click("#app button");
    await expect.poll(() => browser.evaluate("fixture.popups[0].closed")).toBe(true);
    await expect
      .poll(() => browser.evaluate("document.querySelector('#app button').textContent.trim()"))
      .toBe("Продолжить с ChatGPT");
    await browser.evaluate("fixture.release()");
    await expect.poll(() => browser.evaluate("fixture.cancelled")).toBe("attempt");
    expect(
      await browser.evaluate("fixture.requests.some(path => path.endsWith('/login/attempt'))"),
    ).toBe(false);
    expect(browser.errors).toEqual([]);
  },
);
