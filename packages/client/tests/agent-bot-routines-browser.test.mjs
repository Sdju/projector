import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const bot = {
  id: "bot-abcdef123456",
  name: "Reviewer",
  agent: "projector",
  projectId: "p1",
  homeChatId: "home-1",
  role: {
    roleId: "role-g",
    botId: "bot-abcdef123456",
    name: "Reviewer",
    displayName: "Reviewer",
    selection: {},
  },
  createdAt: 1,
  updatedAt: 1,
};
const routine = {
  id: "routine-abcdef123456",
  botId: bot.id,
  name: "Morning brief",
  prompt: "Summarize changes",
  schedule: { type: "fixed_time", timeOfDay: "09:00" },
  enabled: true,
  nextRunAt: Date.now() + 3_600_000,
  lastRunAt: Date.now() - 1000,
  lastStatus: "failed",
  lastError: "Ошибка агента: провайдер недоступен",
  lastRunId: "r1",
  consecutiveFailures: 1,
  createdAt: 1,
  updatedAt: 1,
};

const html = `<!doctype html><link rel="icon" href="data:," /><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="fixture"></div>
<script type="module">
import "/packages/client/app/styles.css"
import {createApp,ref,h} from "vue"
import {createMemoryHistory,createRouter} from "vue-router"
import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
import Editor from "/packages/client/modules/agent-bots/ui/AgentBotSettings.vue"
const bot=${JSON.stringify(bot)}
const seed=${JSON.stringify(routine)}
const fixture=window.fixture={bot,routines:[seed],activity:[{...seed,id:"run-1",kind:"routine",routineId:seed.id,trigger:"schedule",createdAt:Date.now()-1000,error:seed.lastError}],memory:"",error:"",runs:0}
const role={id:"role-g",name:"Reviewer",kind:"chat",agent:"projector",selection:{},inherited:false}
const project={id:"p1",name:"Project",path:"/project"}
const reply=(data,ok=true)=>({ok,json:async()=>JSON.parse(JSON.stringify(data))})
window.fetch=async (url,init={})=>{
 const href=String(url)
 const method=init.method||"GET"
 if(href==="/api/agent/roles") return reply({roles:[role],file:"/tmp/roles.json"})
 if(href==="/api/projects") return reply({projects:[project]})
 if(href==="/api/agent/bots") {
  if(method==="GET") return reply({bots:[fixture.bot]})
  return reply({bot:fixture.bot,bots:[fixture.bot]})
 }
 const base="/api/agent/bots/"+bot.id
 if(href===base) return reply({bot:fixture.bot,bots:[fixture.bot]})
 if(href===base+"/memory") return reply({text:""})
 if(href===base+"/routines") {
  if(method==="POST") {
   const input=JSON.parse(init.body)
   const created={...seed,id:"routine-111111111111",name:input.name,prompt:input.prompt,schedule:input.schedule,expires:undefined,lastStatus:"never",lastError:null,lastRunAt:null,nextRunAt:Date.now()+1800000}
   fixture.routines.push(created)
   return reply({routine:created,routines:fixture.routines})
  }
  return reply({routines:fixture.routines})
 }
 if(href.startsWith(base+"/activity")) return reply({activity:fixture.activity})
 if(href===base+"/routines/"+seed.id+"/run"&&method==="POST") {
  fixture.runs++
  fixture.activity.unshift({...fixture.activity[0],id:"run-"+fixture.runs,status:"succeeded",error:null,resultPreview:"Brief ready",trigger:"manual"})
  return reply({run:{id:"run-"+fixture.runs,status:"queued"},routines:fixture.routines})
 }
 if(href===base+"/routines/"+seed.id+"/pause"&&method==="POST") {
  fixture.routines[0]={...fixture.routines[0],enabled:false,nextRunAt:null}
  return reply({routine:fixture.routines[0],routines:fixture.routines})
 }
 if(href===base+"/routines/"+seed.id+"/resume"&&method==="POST") {
  fixture.routines[0]={...fixture.routines[0],enabled:true,nextRunAt:Date.now()+60000}
  return reply({routine:fixture.routines[0],routines:fixture.routines})
 }
 return reply({error:href},false)
}
const commands=new Map()
const scope={activate(){},dispose(){},registerCommand(command){commands.set(command.id,command);return()=>commands.delete(command.id)},resolveKeybinding(){},describe(id){return commands.get(id)},async executeCommand(id,args){return commands.get(id).run(args)}}
const router=createRouter({history:createMemoryHistory(),routes:[{path:"/",component:{template:"<div/>"}}]})
createApp({render:()=>h(Editor,{botId:bot.id,onOpen:()=>{}})}).use(router).provide(commandHostKey,{revision:ref(0),createScope:()=>scope,reportError(error){fixture.error=String(error)}}).mount("#fixture")
fixture.ready=true
</script>`;

test(
  "bot routines show the last error and support create, run and pause",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const server = await createBrowserFixture({ pages: { "/routines": html } });
    onTestFinished(() => server.close());
    const page = await createChromium(server.directory);
    onTestFinished(() => page.close());
    await page.viewport(900, 1200);
    await page.open(server.url("/routines"));
    const result = await page.evaluate(`(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 const until=async f=>{for(let i=0;i<200;i++){if(await f())return;await wait(30)}throw Error("Timed out: "+f)}
 const buttons=()=>[...document.querySelectorAll("button")]
 const click=text=>buttons().find(b=>b.textContent.includes(text)).click()
 const input=(element,value)=>{element.value=value;element.dispatchEvent(new Event("input",{bubbles:true}))}
 await until(()=>document.body.textContent.includes("Ошибка агента: провайдер недоступен"))
 const initialError=document.querySelector(".routine-error").textContent
 click("Запустить сейчас")
 await until(()=>window.fixture.runs===1)
 await until(()=>document.body.textContent.includes("Brief ready"))
 click("Приостановить")
 await until(()=>buttons().some(b=>b.textContent.includes("Возобновить")))
 click("Новое расписание")
 await until(()=>document.querySelectorAll("textarea").length>=2)
 const nameInput=[...document.querySelectorAll("input")].find(i=>i.placeholder==="Утренний brief")
 input(nameInput,"Evening brief")
 const textareas=[...document.querySelectorAll("textarea")]
 const prompt=textareas.find(t=>t.placeholder.includes("утренний"))
 input(prompt,"Summarize the evening")
 await until(()=>buttons().some(b=>b.textContent.includes("Создать расписание")&&!b.disabled))
 click("Создать расписание")
 await until(()=>document.body.textContent.includes("Evening brief"))
 return {initialError,routines:window.fixture.routines.length,paused:window.fixture.routines[0].enabled===false,runs:window.fixture.runs,error:window.fixture.error,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}
})()`);
    expect(result).toEqual({
      initialError: "Ошибка агента: провайдер недоступен",
      routines: 2,
      paused: true,
      runs: 1,
      error: "",
      overflow: 0,
    });
  },
);
