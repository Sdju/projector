import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><link rel="icon" href="data:," /><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="fixture"></div>
<script type="module">
import "/packages/client/app/styles.css"
import {createApp,ref} from "vue"
import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
import Editor from "/packages/client/modules/agent-routers/ui/AgentRouterSettings.vue"
const fixture=window.fixture={previews:0}
const candidates=["one","two"].map(id=>({id,backend:"projector",selection:{provider:"local:"+id}}))
const controls=new Promise(resolve=>fixture.controls=resolve)
const reply=data=>({ok:true,json:async()=>data})
window.fetch=async url=>{
 if(url.includes("/controls")){
 await controls
 const options=candidates.map(c=>({value:c.selection.provider,name:c.id}))
 return reply({controls:[{id:"provider",options},{id:"mode",name:"Mode",options}]})
 }
 if(url.endsWith("/preview")){
 fixture.previews++
 await new Promise(resolve=>fixture.resolve=resolve)
 return reply({decision:{chosen:{candidateId:fixture.previews===1?"one":"two"},evaluations:candidates.map(c=>({candidateId:c.id,reason:"Неделя · потрачено 20%, по плану 40%"}))}})
 }
 return reply({routers:[{name:"Test",id:"router-test",strategy:"pace",candidates}]})
}
const scope={activate(){},dispose(){},registerCommand(){return ()=>{}},resolveKeybinding(){}}
createApp(Editor).provide(commandHostKey,{revision:ref(0),createScope:()=>scope}).mount("#fixture")
fixture.ready=true
</script>`;

test(
  "router keeps controls stationary across delayed options and previews",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const server = await createBrowserFixture({ pages: { "/router": html } });
    onTestFinished(() => server.close());
    const page = await createChromium(server.directory);
    onTestFinished(() => page.close());
    for (const width of [900, 360]) {
      await page.viewport(width, 1400);
      await page.open(server.url("/router") + "?width=" + width);
      const result = await page.evaluate(`(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 const until=async f=>{for(let i=0;i<160;i++){if(f())return;await wait(30)}throw Error("Timed out: "+f)}
 const find=s=>document.querySelector(s)
 await until(()=>find(".router-tile"))
 find(".router-tile").click()
 await until(()=>find(".sub-card"))
 const measure=()=>[find(".editor-card").offsetHeight,...[...document.querySelectorAll(".sub-card > .grid-2 select,.sub-head button")].filter(e=>e.offsetWidth).map(e=>e.getBoundingClientRect().top)]
 const before=measure()
 fixture.controls()
 await until(()=>fixture.previews===1)
 const loading=measure()
 fixture.resolve()
 await until(()=>find(".reason").textContent)
 const first=measure()
 const name=find(".editor-card input")
 name.value="Updated"
 name.dispatchEvent(new Event("input"))
 await wait(550)
 const renamed=fixture.previews
 const strategy=find(".editor-card select")
 strategy.value="ordered"
 strategy.dispatchEvent(new Event("change"))
 await until(()=>fixture.previews===2)
 const pending=measure()
 fixture.resolve()
 await until(()=>find(".sub-card:last-child .ui-badge:not(.reserved)"))
 return {before,loading,first,renamed,pending,after:measure(),overflow:document.documentElement.scrollWidth-innerWidth}
})()`);
      expect(result.renamed).toBe(1);
      expect(result.overflow).toBe(0);
      for (const stage of ["loading", "first", "pending", "after"])
        expect(result[stage], width + " " + stage).toEqual(result.before);
    }
  },
);
