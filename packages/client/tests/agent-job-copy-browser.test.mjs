import { expect } from "vite-plus/test";
import { browserTest } from "../../../tests/fixtures/browser-test.mjs";
import { chromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><link rel="icon" href="data:,">
<div id="app" style="height:100vh"></div>
<script type="module">
import "/packages/client/app/styles.css";
import {createApp,h} from "vue";
import {provideIdeCommands} from "/packages/client/modules/ide/index.ts";
import {UiDialogHost} from "/packages/client/modules/ui/UiDialogHost/index.ts";
import Job from "/packages/client/modules/agent/modules/jobs/ui/AgentJobTab.vue";
import {registerJobCommands} from "/packages/client/modules/agent/model/job-commands.ts";
const job = {id:"aaaaaaaaaaaa", projectId:"p1", backend:"codex", task:"Review", status:"error",
  createdAt:Date.now(), endedAt:Date.now(), files:[], pending:[], result:"", rev:1,
  worktree:{id:"12345678",branch:"projector/12345678"}};
const fixture = window.fixture = {calls:[]};
window.fetch = async url => {
  const path = String(url).split("?")[0];
  if (path.endsWith("/worktree/merge")) return Response.json({merged:true,removed:false,message:"Копия сохранена"});
  if (path.endsWith("/worktree/discard")) {
    await new Promise(resolve => fixture.finish = resolve);
    delete job.worktree;
    job.worktreeCleared = true;
    return Response.json({discarded:true});
  }
  if (path.endsWith("/"+job.id)) return Response.json({job:{...job,result:"FIX: замечание"},journal:[
    {at:1,event:"text",data:{text:"Проверяю"}},
    {at:2,event:"thought",data:{text:"Анализ"}},
    {at:3,event:"text",data:{text:"FIX: замечание"}}
  ]});
  return Response.json({bindings:[],jobs:[]});
};
let scope;
createApp({setup(){
  const {api} = provideIdeCommands();
  scope = api.createScope("editor:p1",()=>({surface:"editor", projectId:"p1"}));
  return ()=>[h(Job,{projectId:"p1",job:job.id}),h(UiDialogHost)];
}}).mount("#app");
registerJobCommands((id,title,run)=>scope.registerCommand({id,title,run(args){
  fixture.calls.push([id,args.job]);
  return run(args);
}}),"p1");
fixture.ready=true;
</script>`;

const jobTest = browserTest(() => ({ pages: { "/job": html } }));
jobTest(
  "job copy actions confirm IDE commands and disable continuation during discard",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { browser, fixture } }) => {
    await browser.open(fixture.url("/job"));
    const click = (selector) => browser.click(selector, { stable: true });
    const confirm = '.dialog-form button[type="submit"]';
    const resume = '[aria-label="Продолжить задание"]';
    await click('[aria-label="Влить изменения в проект"]');
    expect(await browser.evaluate("fixture.calls")).toEqual([]);
    expect(await browser.evaluate("document.body.innerText.split('FIX: замечание').length-1")).toBe(
      1,
    );
    await click(confirm);
    await expect
      .poll(() => browser.evaluate("document.body.innerText"))
      .toContain("Копия сохранена");
    await click('[aria-label="Отбросить копию"]');
    await click(confirm);
    await expect.poll(() => browser.evaluate("!!fixture.finish")).toBe(true);
    expect(await browser.evaluate(`document.querySelector('${resume}').disabled`)).toBe(true);
    await browser.evaluate("fixture.finish()");
    await expect.poll(() => browser.evaluate(`!!document.querySelector('${resume}')`)).toBe(false);
    expect(await browser.evaluate("fixture.calls")).toEqual([
      ["ide.agent.job.merge", "aaaaaaaaaaaa"],
      ["ide.agent.job.discard", "aaaaaaaaaaaa"],
    ]);
  },
);
