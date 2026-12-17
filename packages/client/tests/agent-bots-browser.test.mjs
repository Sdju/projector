import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><link rel="icon" href="data:," /><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="fixture"></div>
<script type="module">
import "/packages/client/app/styles.css"
import {createApp,ref} from "vue"
import {createMemoryHistory,createRouter} from "vue-router"
import { commandHostKey } from "/packages/client/common/utilities/commands.ts";
import Editor from "/packages/client/modules/agent-bots/ui/AgentBotSettings.vue"
const fixture=window.fixture={bots:[],memory:"",error:""}
const role={id:"role-g",name:"Reviewer",kind:"chat",agent:"projector",selection:{},inherited:false}
const project={id:"p1",name:"Project",path:"/project"}
const reply=data=>({ok:true,json:async()=>data})
window.fetch=async (url,init={})=>{
 const href=String(url)
 if(href==="/api/agent/roles") return reply({roles:[role],file:"/tmp/roles.json"})
 if(href==="/api/projects") return reply({projects:[project]})
 if(href==="/api/agent/bots"&&!init.method) return reply({bots:fixture.bots})
 if(href==="/api/agent/bots"&&init.method==="POST") {
  const input=JSON.parse(init.body)
  const bot={id:"bot-abcdef123456",name:input.name,agent:"projector",projectId:input.projectId,homeChatId:"home-1",role:{roleId:role.id,botId:"bot-abcdef123456",name:role.name,displayName:input.name,selection:{}},createdAt:1,updatedAt:1}
  fixture.bots=[bot]
  return reply({bot,bots:fixture.bots})
 }
 if(href==="/api/agent/bots/bot-abcdef123456/memory") {
  if(init.method==="PUT") fixture.memory=JSON.parse(init.body).text
  if(init.method==="DELETE") fixture.memory=fixture.memory.split("\\n").filter(line=>line.trim()!==JSON.parse(init.body).fact).join("\\n")
  return reply({text:fixture.memory})
 }
 if(href.includes("/routines")&&!init.method) return reply({routines:[]})
 if(href.includes("/activity")) return reply({activity:[]})
 if(href.endsWith("/items")&&!init.method) return reply({items:[]})
 if(href.endsWith("/waits")&&!init.method) return reply({waits:[]})
 if(href==="/api/agent/bots/bot-abcdef123456"&&init.method==="PUT") {
  fixture.bots[0].name=JSON.parse(init.body).name
  fixture.bots[0].role.displayName=fixture.bots[0].name
  return reply({bot:fixture.bots[0],bots:fixture.bots})
 }
 return reply({error:href},false)
}
const commands=new Map()
const scope={activate(){},dispose(){},registerCommand(command){commands.set(command.id,command);return()=>commands.delete(command.id)},resolveKeybinding(){},describe(id){return commands.get(id)},async executeCommand(id,args){return commands.get(id).run(args)}}
const router=createRouter({history:createMemoryHistory(),routes:[{path:"/",component:{template:"<div/>"}}]})
createApp(Editor).use(router).provide(commandHostKey,{revision:ref(0),createScope:()=>scope,reportError(error){fixture.error=String(error)}}).mount("#fixture")
fixture.ready=true
</script>`;

test(
  "bot settings create a persistent bot and edit its memory",
  { skip: !chromium, timeout: 90000 },
  async ({ onTestFinished }) => {
    const server = await createBrowserFixture({ pages: { "/bots": html } });
    onTestFinished(() => server.close());
    const page = await createChromium(server.directory);
    onTestFinished(() => page.close());
    await page.viewport(900, 1100);
    await page.open(server.url("/bots"));
    const result = await page.evaluate(`(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 const until=async f=>{for(let i=0;i<160;i++){if(f())return;await wait(30)}throw Error("Timed out: "+f)}
 const buttons=()=>[...document.querySelectorAll("button")]
 const click=text=>buttons().find(b=>b.textContent.includes(text)).click()
 const input=(element,value)=>{element.value=value;element.dispatchEvent(new Event("input",{bubbles:true}))}
 await until(()=>buttons().some(b=>b.textContent.includes("Новый бот")))
 click("Новый бот")
 await until(()=>document.querySelector("input")&&document.querySelectorAll("select").length===2)
 input(document.querySelector("input"),"Reviewer")
 const selects=document.querySelectorAll("select")
 selects[0].value="role-g";selects[0].dispatchEvent(new Event("change",{bubbles:true}))
 selects[1].value="p1";selects[1].dispatchEvent(new Event("change",{bubbles:true}))
 await until(()=>buttons().some(b=>b.textContent.includes("Создать бота")&&!b.disabled))
 click("Создать бота")
 await until(()=>document.querySelector("textarea"))
 const memory=document.querySelector("textarea")
 input(memory,"Check diff\\nBe concise")
 await until(()=>buttons().some(b=>b.textContent.includes("Сохранить память")&&!b.disabled))
 click("Сохранить память")
 await until(()=>buttons().filter(b=>b.textContent.includes("Забыть")).length===2)
 buttons().find(b=>b.textContent.includes("Забыть")).click()
 await until(()=>window.fixture.memory==="Be concise")
 return {name:document.querySelector(".bot-heading h3").textContent,memory:window.fixture.memory,error:window.fixture.error,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}
})()`);
    expect(result).toEqual({ name: "Reviewer", memory: "Be concise", error: "", overflow: 0 });
  },
);
