import { expect, test, vi } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

test(
  "a busy chat catches up after a server notification and a stale PUT",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async ({ onTestFinished }) => {
    const html = `<!doctype html><div id="chat"></div><script type="module">
    import {createApp,h} from "vue";
    import {createState} from "/packages/client/modules/agent-core/model/chat-state.ts";
    import {watchChat} from "/packages/client/modules/agent-core/model/chat-sync.ts";
    import {saveChat} from "/packages/client/modules/agent-core/model/save-chat.ts";
    import {loadHistory} from "/packages/client/modules/agent-core/model/load-history.ts";
    const state=createState();
    state.busy=true;
    const url="/api/agent/history/example";
    const fixture=window.fixture={state,reads:0,writes:[],save:()=>saveChat("example",url,state)};
    const originalFetch=window.fetch;
    window.fetch=async(path,init)=>{
      if(path!==url) return originalFetch(path,init);
      if(init?.method==="PUT"){
        fixture.writes.push(JSON.parse(init.body).continuationRevision);
        return Response.json({code:"chat_continued"},{status:409});
      }
      fixture.reads++;
      return Response.json({continuationRevision:fixture.reads,turns:[{role:"assistant",id:"a",text:"answer "+fixture.reads,tools:[]}]});
    };
    createApp({setup(){
      watchChat("example",()=>state.busy||state.loading,()=>loadHistory(url,state,true));
      return ()=>h("div",state.turns.at(-1)?.text);
    }}).mount("#chat");
    fixture.ready=true;
  </script>`;
    const fixture = await createBrowserFixture({ pages: { "/sync": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/sync"));
    await browser.evaluate(
      'window.dispatchEvent(new CustomEvent("projector:chat-changed",{detail:{chat:"example"}}))',
    );
    expect(await browser.evaluate("fixture.reads")).toBe(0);
    await browser.evaluate("fixture.state.busy=false");
    const answer = () => browser.evaluate('document.querySelector("#chat").textContent');
    await vi.waitFor(async () => expect(await answer()).toBe("answer 1"));
    await browser.evaluate('fixture.state.queue.push({id:"q",text:"pending",parts:[]})');
    await browser.evaluate("fixture.save()");
    await vi.waitFor(async () => expect(await answer()).toBe("answer 2"));
    expect(await browser.evaluate("fixture.writes")).toEqual([1]);
    expect(await browser.evaluate("fixture.state.queue.map(q=>q.text)")).toEqual(["pending"]);
  },
);

test(
  "the next queued message waits for its PUT, survives chat_busy once and retries with the committed revision",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async ({ onTestFinished }) => {
    const html = `<!doctype html><html><body><script type="module">
import {registerClientAgent} from "/packages/client/modules/agents-integration/catalog/index.ts";
import {useAgent} from "/packages/client/modules/agent-core/model/session.ts";
registerClientAgent({backend:"projector",builtin:true,title:"Projector"});
const f=window.fixture={requests:[],saves:[],blocked:false};
const original=window.fetch;
const delay=Promise.withResolvers();
f.release=()=>delay.resolve();
window.fetch=async(url,init={})=>{
 if(String(url).startsWith("/api/agent/history/")){
   if(init.method==="PUT"){
     const saved=JSON.parse(init.body);
     f.saves.push(saved);
     if(!f.blocked && saved.turns.length===2){
       f.blocked=true;
       await delay.promise;
     }
   }
   return Response.json({turns:[]});
 }
 if(url==="/api/agent"){
    const body=JSON.parse(init.body);
    f.requests.push(body);
    if(f.requests.length===2)return Response.json({code:"chat_busy",error:"busy"},{status:409});
    const emit=(event,data)=>window.dispatchEvent(new CustomEvent("projector:agent",{detail:{stream:body.stream,event,data}}));
    emit("text",{text:"partial"});
    emit("done",{text:"complete"});
    emit("history-committed",{revision:9,assistantId:body.assistantId});
    emit("end",{});
    return Response.json({accepted:true},{status:202});
 }
 return original(url,init);
};
const chat=f.chat=useAgent("sync-queue");
void chat.send("first"); f.ready=true;
</script></body></html>`;
    const fixture = await createBrowserFixture({ pages: { "/queue": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/queue"));
    await expect.poll(() => browser.evaluate("window.fixture?.blocked")).toBe(true);
    await browser.evaluate('fixture.chat.send("second")');
    expect(await browser.evaluate("fixture.requests.length")).toBe(0);
    await browser.evaluate("fixture.release()");
    await expect.poll(() => browser.evaluate("fixture.chat.error.value")).toBe("busy");
    expect(await browser.evaluate("fixture.requests.map(r=>r.message)")).toEqual([
      "first",
      "second",
    ]);
    expect(await browser.evaluate("fixture.chat.queue.value.map(q=>q.text)")).toEqual(["second"]);
    expect(await browser.evaluate("fixture.chat.turns.value.map(t=>t.text)")).toEqual([
      "first",
      "complete",
    ]);
    expect(
      await browser.evaluate("fixture.saves.find(s=>s.turns.length===4).continuationRevision"),
    ).toBe(9);
    await browser.evaluate("fixture.chat.sendQueuedNow(fixture.chat.queue.value[0].id)");
    await expect
      .poll(() => browser.evaluate("fixture.chat.turns.value.map(t=>t.text)"))
      .toEqual(["first", "complete", "second", "complete"]);
    expect(await browser.evaluate("fixture.chat.queue.value.length")).toBe(0);
  },
);
