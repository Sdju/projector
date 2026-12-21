import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><link rel="icon" href="data:," /><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="fixture"></div>
<script type="module">
import "/packages/client/app/styles.css"
import {createApp,h,ref} from "vue"
import {commandHostKey} from "/packages/client/modules/ui/commands/commands.ts"
import BotGroupChat from "/packages/client/modules/agent-bots/ui/BotGroupChat.vue"
import {ChatConversation, ChatComposer} from "/packages/client/modules/chat/index.ts"
const role={roleId:"role-1",name:"Middle",displayName:"Middle",selection:{}}
const bot={id:"bot-2ccd919dd744",name:"Middle",agent:"projector",projectId:"p1",homeChatId:"home-1",role,createdAt:1,updatedAt:1}
const group={id:"grp-a5890c953021",name:"Комната",projectId:"p1",members:[{botId:bot.id,chatId:"room-1",joinedAt:1}],replyMode:{kind:"all"},revision:1,createdAt:1,updatedAt:1}
const messages=[{id:"m1",sequence:1,groupId:group.id,author:{kind:"owner"},text:"Привет",createdAt:1,turns:[{id:"t1",messageId:"m1",groupId:group.id,botId:bot.id,botName:"Old Middle",agent:bot.agent,chatId:"room-1",status:"done",text:"До работы\\nОтвет **бота**",tools:[{id:"work1",name:"read",status:"done",detail:"готово"}],parts:[{type:"text",text:"До работы"},{type:"tool",id:"work1"},{type:"text",text:"Ответ **бота**"}],createdAt:2}]}]
const mode=ref("group")
const fixture=window.fixture={get mode(){return mode.value},set mode(value){mode.value=value},sent:"",ready:false}
const reply=data=>({ok:true,status:200,json:async()=>data})
window.fetch=async(url,init={})=>{
 const href=String(url)
 if(href==="/api/agent/bot-groups/"+group.id+"/messages"&&!init.method)return reply({group,messages,hasMore:false})
 if(href==="/api/agent/bot-groups/"+group.id+"/messages"&&init.method==="POST"){
  fixture.sent=JSON.parse(init.body)
  await new Promise(resolve=>fixture.finish=resolve)
  return reply({message:{id:"m2",sequence:2,groupId:group.id,author:{kind:"owner"},text:fixture.sent.text,createdAt:3,turns:[]}},)
 }
 if(href==="/api/agent/bots")return reply({bots:[bot]})
 if(href.startsWith("/api/agent/attachments"))return reply({id:"image-1",name:"pixel.png",mime:"image/png",path:"/tmp/pixel.png"})
 return reply({})
}
const draft=ref("")
const normalTurns=[{id:"m1",role:"user",text:"Привет",at:1,tools:[]},{id:"t1",role:"assistant",text:"До работы\\nОтвет **бота**",at:2,tools:[{id:"work1",name:"read",status:"done",detail:"готово"}],parts:[{type:"text",text:"До работы"},{type:"tool",id:"work1"},{type:"text",text:"Ответ **бота**"}]}]
const scope={activate(){},dispose(){},registerCommand(){return()=>{}},resolveKeybinding(){},describe(){},async executeCommand(){}}
createApp({setup(){return()=>mode.value==="group"?h(BotGroupChat,{groupId:group.id,projectId:"p1"}):h("div",{class:"agent-chat",style:"height:100%;display:flex;flex-direction:column"},[h(ChatConversation,{turns:normalTurns,loading:false,projectId:"p1",roleFor:turn=>turn.role==="assistant"?role:undefined}),h(ChatComposer,{modelValue:draft.value,"onUpdate:modelValue":value=>draft.value=value,busy:false,error:"",copied:false})])}}).provide(commandHostKey,{revision:ref(0),createScope:()=>scope,reportError(error){throw error}}).mount("#fixture")
fixture.ready=true
</script>`;

test(
  "group and personal chats share message and composer presentation",
  { skip: !chromium, timeout: 90000, retry: 1 },
  async ({ onTestFinished }) => {
    const server = await createBrowserFixture({ pages: { "/chats": html } });
    onTestFinished(() => server.close());
    const page = await createChromium(server.directory);
    onTestFinished(() => page.close());
    await page.viewport(900, 800);
    await page.open(server.url("/chats"));
    const result = await page.evaluate(`(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 const until=async f=>{for(let i=0;i<160;i++){if(f())return;await wait(30)}throw Error("Timed out: "+f)}
 const read=()=>{
  const user=document.querySelector(".user-message")
  const answer=document.querySelector(".agent-message")
  const composer=document.querySelector(".composer")
  const log=document.querySelector(".chat-log")
  const style=e=>{const s=getComputedStyle(e);return {padding:s.padding,borderRadius:s.borderRadius,fontSize:s.fontSize,lineHeight:s.lineHeight,background:s.backgroundColor,maxWidth:s.maxWidth}}
  return {user:style(user),answer:style(answer),composer:style(composer),log:style(log),sequence:[...document.querySelectorAll(".assistant [data-message-part]")].map(e=>e.dataset.messagePart),send:document.querySelector(".send-button")?.getAttribute("aria-label")}
 }
 await until(()=>document.querySelector(".group-chat .agent-message"))
 const group=read()
 const author=document.querySelector(".speaker-name")?.textContent
 const editor=document.querySelector(".group-chat .cm-content")
 editor.focus();document.execCommand("insertText",false,"@M")
 await until(()=>document.querySelector(".suggestion"))
 const mention=document.querySelector(".suggestion .label").textContent.trim()
 const scroller=document.querySelector(".group-chat .cm-scroller")
 const initialHeight=scroller.getBoundingClientRect().height
 document.execCommand("selectAll");document.execCommand("insertText",false,"первая\\nвторая\\nтретья\\nчетвёртая")
 await until(()=>scroller.getBoundingClientRect().height>initialHeight)
 const grew=scroller.getBoundingClientRect().height>initialHeight
 document.execCommand("selectAll");document.execCommand("insertText",false,"@Middle проверка ")
 const data=new DataTransfer();data.items.add(new File(["png"],"pixel.png",{type:"image/png"}))
 editor.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))
 await until(()=>document.querySelector(".group-chat .composer-chip"))

 await until(()=>!document.querySelector(".send-button").disabled)
 const features={codeMirror:!!editor,textarea:!!document.querySelector(".group-chat textarea"),dictation:!!document.querySelector('.group-chat [aria-label="Начать диктовку"]'),grew}
 document.querySelector(".send-button").click()
 await until(()=>window.fixture.sent)
 editor.focus()
 document.execCommand("selectAll");document.execCommand("insertText",false,"Следующий вопрос")
 window.fixture.finish()
 await until(()=>document.querySelectorAll(".group-chat .user-message").length===2)
 const draft=editor.textContent
 window.fixture.mode="personal"
 await until(()=>document.querySelector(".agent-chat .agent-message"))
 await wait(100)
 return {author,draft,group,personal:read(),mention,sent:window.fixture.sent,features,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}
})()`);
    expect(result.personal).toEqual(result.group);
    expect(result.group.sequence).toEqual(["text", "work", "text"]);
    expect(result.mention).toBe("@Middle");
    expect(result.author).toBe("Old Middle");
    expect(result.draft).toBe("Следующий вопрос");
    expect(result.sent.text).toBe("@Middle проверка [pixel.png]");
    expect(result.sent.content).toContainEqual({
      type: "image",
      id: "image-1",
      name: "pixel.png",
      mime: "image/png",
    });
    expect(result.features).toEqual({
      codeMirror: true,
      textarea: false,
      dictation: true,
      grew: true,
    });
    expect(result.overflow).toBe(0);
    expect(page.errors).toEqual([]);
  },
);
