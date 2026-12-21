import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const bot = {
  id: "bot-abcdef123456",
  name: "Worker",
  agent: "projector",
  projectId: "p1",
  homeChatId: "home-1",
  role: {
    roleId: "role-g",
    botId: "bot-abcdef123456",
    name: "Worker",
    displayName: "Worker",
    selection: {},
  },
  createdAt: 1,
  updatedAt: 1,
};

const settingsHtml = `<!doctype html><link rel="icon" href="data:," /><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="fixture"></div>
<script type="module">
import "/packages/client/app/styles.css"
import {createApp,ref,h} from "vue"
import {createMemoryHistory,createRouter} from "vue-router"
import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
import Editor from "/packages/client/modules/agent-bots/ui/AgentBotSettings.vue"
const bot=${JSON.stringify(bot)}
const now=Date.now()
const fixture=window.fixture={
 bot,
 items:[{id:"item-abcdef123456",botId:bot.id,projectId:"p1",chat:bot.homeChatId,title:"Довести PR",doneMeans:"CI зелёный",status:"needs-user",links:[],question:"Вливать?",questions:[],comments:[],revision:2,createdAt:now,updatedAt:now,finishedAt:null}],
 waits:[{id:"wait-abcdef123456",botId:bot.id,kind:"reminder",prompt:"Проверь CI",fireAt:now+60000,itemId:null,status:"pending",error:null,resultPreview:null,createdAt:now,updatedAt:now,startedAt:null,endedAt:null,chatId:bot.homeChatId,agentRunId:null,userTurnId:null,assistantTurnId:null}],
 answers:[],error:""
}
const role={id:"role-g",name:"Worker",kind:"chat",agent:"projector",selection:{},inherited:false}
const project={id:"p1",name:"Project",path:"/project"}
const reply=(data,ok=true)=>({ok,json:async()=>JSON.parse(JSON.stringify(data))})
window.fetch=async (url,init={})=>{
 const href=String(url), method=init.method||"GET"
 if(href==="/api/agent/roles") return reply({roles:[role],file:"/tmp/roles.json"})
 if(href==="/api/projects") return reply({projects:[project]})
 if(href==="/api/agent/bots") return reply({bots:[fixture.bot]})
 const base="/api/agent/bots/"+bot.id
 if(href===base) return reply({bot:fixture.bot,bots:[fixture.bot]})
 if(href===base+"/memory") return reply({text:""})
 if(href===base+"/routines") return reply({routines:[]})
 if(href.startsWith(base+"/activity")) return reply({activity:[]})
 if(href===base+"/items"&&method==="GET") return reply({items:fixture.items})
 if(href===base+"/items"&&method==="POST") {
  const input=JSON.parse(init.body)
  const created={...fixture.items[0],id:"item-111111111111",status:input.status||"planned",title:input.title,doneMeans:input.doneMeans||"",question:null,revision:1}
  fixture.items.push(created)
  return reply({item:created,items:fixture.items})
 }
 if(href===base+"/items/item-abcdef123456/answer") {
  const input=JSON.parse(init.body)
  fixture.answers.push(input.text)
  fixture.items[0]={...fixture.items[0],status:"working",question:null}
  return reply({item:fixture.items[0]})
 }
 if(href===base+"/waits"&&method==="GET") return reply({waits:fixture.waits})
 if(href===base+"/waits"&&method==="POST") {
  const input=JSON.parse(init.body)
  const created={...fixture.waits[0],id:"wait-111111111111",prompt:input.prompt,kind:input.kind}
  fixture.waits.push(created)
  return reply({wait:created,waits:fixture.waits})
 }
 if(href===base+"/waits/wait-abcdef123456/cancel") {
  fixture.waits[0]={...fixture.waits[0],status:"canceled"}
  return reply({wait:fixture.waits[0],waits:fixture.waits})
 }
 return reply({error:href},false)
}
const commands=new Map()
const scope={activate(){},dispose(){},registerCommand(command){commands.set(command.id,command);return()=>commands.delete(command.id)},resolveKeybinding(){},describe(id){return commands.get(id)},async executeCommand(id,args){return commands.get(id).run(args)}}
const router=createRouter({history:createMemoryHistory(),routes:[{path:"/",component:{template:"<div/>"}}]})
createApp({render:()=>h(Editor,{botId:bot.id,onOpen:()=>{}})}).use(router).provide(commandHostKey,{revision:ref(0),createScope:()=>scope,reportError(error){fixture.error=String(error)}}).mount("#fixture")
fixture.ready=true
</script>`;

const itemRowHtml = `<!doctype html><link rel="icon" href="data:," /><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="fixture"></div>
<script type="module">
import "/packages/client/app/styles.css"
import {createApp,h} from "vue"
import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
import Row from "/packages/client/modules/agent/modules/jobs/ui/AgentInboxRow.vue"
const now=Date.now()
const fixture=window.fixture={answered:[],error:""}
const botItem={id:"item-abcdef123456",botId:"bot-abcdef123456",projectId:"p1",chat:"home-1",title:"Довести PR",doneMeans:"CI",status:"needs-user",links:[],question:"Вливать?",questions:[],comments:[],revision:2,createdAt:now,updatedAt:now,finishedAt:null,botName:"Worker"}
const item={key:"|item|item-abcdef123456",kind:"item",id:botItem.id,botId:botItem.botId,item:botItem,sourceId:"",sourceName:"Это устройство",sourceBase:"",projectId:"p1",projectPath:"/project",projectName:"Project",backend:"projector",agent:"Worker",topic:botItem.title,status:"needs-user",category:"attention",pending:[],createdAt:now}
window.fetch=async (url,init={})=>{
 const href=String(url)
 if(href==="/api/agent/bots/bot-abcdef123456/items/item-abcdef123456/answer") {
  fixture.answered.push(JSON.parse(init.body).text)
  return {ok:true,json:async()=>({item:{...botItem,status:"working"}})}
 }
 return {ok:true,json:async()=>({})}
}
const commands=new Map()
const scope={activate(){},dispose(){},registerCommand(command){commands.set(command.id,command);return()=>commands.delete(command.id)},resolveKeybinding(){},describe(id){return commands.get(id)},async executeCommand(id,args){return commands.get(id).run(args)}}
createApp({render:()=>h(Row,{item,href:"/projects/project?bot=bot-abcdef123456"})}).provide(commandHostKey,{revision:{value:0},createScope:()=>scope,reportError(error){fixture.error=String(error)}}).mount("#fixture")
fixture.ready=true
</script>`;

const wait = async (page, expression, ms = 8000) => {
  for (let waited = 0; waited < ms; waited += 50) {
    if (await page.evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(await page.evaluate(expression)).toBeTruthy();
};

test(
  "bot items and waits render, answer needs-user and cancel a reminder",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/settings": settingsHtml } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/settings"));
    await browser.viewport(900, 1400);
    const result = await browser.evaluate(`(async()=>{
      const wait=ms=>new Promise(r=>setTimeout(r,ms))
      const until=async f=>{for(let i=0;i<160;i++){if(await f())return;await wait(30)}throw Error("Timed out: "+f)}
      const buttons=()=>[...document.querySelectorAll("button")]
      const click=(text,index=0)=>buttons().filter(b=>b.textContent.includes(text))[index].click()
      const input=(element,value)=>{element.value=value;element.dispatchEvent(new Event("input",{bubbles:true}))}
      await until(()=>document.body.textContent.includes("Довести PR"))
      const answer=document.querySelector('input[aria-label="Ответ по обязательству Довести PR"]')
      input(answer,"Да, вливай")
      await until(()=>buttons().some(b=>b.textContent.includes("Ответить")&&!b.disabled))
      click("Ответить")
      await until(()=>window.fixture.answers.length===1)
      wait(0)
      await until(()=>document.body.textContent.includes("в работе"))
      await until(()=>document.body.textContent.includes("Проверь CI"))
      document.querySelector(".wait-row button").click()
      await until(()=>window.fixture.waits[0].status==="canceled")
      click("Новое ожидание")
      await until(()=>document.querySelector('textarea[placeholder*="Проверь"]'))
      input(document.querySelector('textarea[placeholder*="Проверь"]'),"Новое напоминание")
      await until(()=>buttons().filter(b=>b.textContent.trim()==="Создать").some(b=>!b.disabled))
      click("Создать")
      await until(()=>window.fixture.waits.length===2)
      click("Новое обязательство")
      await until(()=>document.querySelector('input[placeholder="Довести PR до готовности"]'))
      input(document.querySelector('input[placeholder="Довести PR до готовности"]'),"Новое обязательство")
      await until(()=>buttons().filter(b=>b.textContent.trim()==="Создать").some(b=>!b.disabled))
      click("Создать")
      await until(()=>window.fixture.items.length===2)
      return {answers:window.fixture.answers,waits:window.fixture.waits.length,items:window.fixture.items.length,error:window.fixture.error}
    })()`);
    expect(result).toEqual({
      answers: ["Да, вливай"],
      waits: 2,
      items: 2,
      error: "",
    });
  },
);

test(
  "a needs-user bot item is answerable in the mobile work center row",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/item": itemRowHtml } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.open(fixture.url("/item"));
    await browser.viewport(390, 844);
    const result = await browser.evaluate(`(async()=>{
      const wait=ms=>new Promise(r=>setTimeout(r,ms))
      const until=async f=>{for(let i=0;i<160;i++){if(await f())return;await wait(30)}throw Error("Timed out: "+f)}
      await until(()=>document.querySelector('input[aria-label="Ответ боту"]'))
      const input=document.querySelector('input[aria-label="Ответ боту"]')
      input.value="Да"
      input.dispatchEvent(new Event("input",{bubbles:true}))
      await until(()=>!document.querySelector('button[type="submit"]').disabled)
      document.querySelector('button[type="submit"]').click()
      await until(()=>window.fixture.answered.length===1)
      return {answered:window.fixture.answered,error:window.fixture.error,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}
    })()`);
    expect(result).toEqual({ answered: ["Да"], error: "", overflow: 0 });
  },
);
