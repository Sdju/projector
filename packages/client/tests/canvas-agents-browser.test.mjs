import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><html lang="ru"><head><link rel="icon" href="data:," /></head>
<body><div id="app"></div><script type="module">
import "/packages/client/app/styles.css";
import { createApp, ref } from "vue";
import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
import { createCommandService } from "/packages/core/modules/ide/index.ts";
import CanvasAction from "/packages/client/modules/canvas/CanvasAction.vue";
const block = {id:"start",type:"workflow",workflowId:"review",label:"Запустить"};
const step = window.step = {id:"inspect",label:"Проверка",kind:"agent",status:"running",startedAt:Date.now()-5000,
  agent:{backend:"fake",role:"Ревьюер",operation:"read",files:[]},usage:{model:"routed"}};
const run = window.run = {id:"abcdef123456",status:"running",steps:[step]};
window.fetch = async url => {
  if(url === "/api/workflows/runs/"+run.id) return Response.json({run});
  throw new Error("Unexpected request: "+url);
};
const service = createCommandService();
let app;
window.reopen = () => {
  app?.unmount();
  app = createApp(CanvasAction, {projectId:"p",block,doc:{id:"board",runs:{start:run.id}},execute(){}});
  app.provide(commandHostKey,{revision:ref(0),createScope:(id,context)=>service.createScope(id,context)});
  app.mount("#app");
};
window.reopen();
window.fixture = { ready: true };
</script></body></html>`;

test(
  "Canvas restores live agent steps on reconnect and reopening, then freezes duration",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async () => {
    const fixture = await createBrowserFixture({ pages: { "/__agents": html } });
    const browser = await createChromium(fixture.directory);
    try {
      await browser.open(fixture.url("/__agents"));
      await browser.viewport(360, 700);
      const content = 'document.querySelector(".workflow-agent")?.innerText';
      const timer = 'document.querySelector(".workflow-agent .agent-duration")?.textContent';
      const wait = async (expression) => {
        for (let i = 0; i < 160; i++) {
          if (await browser.evaluate(expression)) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error(expression + JSON.stringify(browser.errors));
      };
      await wait(content + '?.includes("read")');
      const initial = await browser.evaluate(content);
      expect(initial).toContain("Ревьюер");
      expect(initial).toContain("routed");
      expect(initial).not.toMatch(/Токены|Стоимость|USD/);
      const start = await browser.evaluate(timer);
      await wait(timer + " !== " + JSON.stringify(start));
      await browser.evaluate(`(() => {
 step.agent.operation="edit";
 step.agent.files=["src/a.ts"];
 step.usage={model:"actual",totalTokens:25,costUsd:0};
 dispatchEvent(new Event("projector:events-open"));
 })()`);
      await wait(content + '?.includes("src/a.ts")');
      const restored = await browser.evaluate(content);
      for (const value of ["actual", "edit", "25", "0 USD"]) expect(restored).toContain(value);
      await browser.evaluate("window.reopen()");
      await wait(content + '?.includes("edit")');
      expect(await browser.evaluate(content)).toContain("src/a.ts");
      await browser.evaluate(`(() => {
 run.status=step.status="done";
 step.endedAt=step.startedAt+8100;
 dispatchEvent(new Event("projector:workflows-changed"));
 })()`);
      await wait(timer + ' === "8.1 с"');
      expect(await browser.evaluate(content)).not.toContain("edit");
      expect(await browser.evaluate("document.documentElement.scrollWidth<=innerWidth")).toBe(true);
      expect(browser.errors).toEqual([]);
    } finally {
      await browser.close();
      await fixture.close();
    }
  },
);
