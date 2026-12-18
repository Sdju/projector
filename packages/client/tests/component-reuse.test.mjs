import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><div id="tracker"></div><div id="docker"></div><div id="usage" style="position:fixed;right:20px;bottom:20px"></div><pre id="result">WAITING</pre>
<script type="module">
import '/packages/client/app/styles.css';
import {createApp,h,ref,nextTick} from 'vue';
import IssueView from '/packages/client/modules/workspace/modules/viewers/ui/IssueView.vue';
import {registerWorkspaceProfile} from '/packages/client/modules/workspace-api/index.ts';
import {useDocker} from '/packages/client/modules/docker/model.ts';
import DockerSidebar from '/packages/client/modules/docker/ui/DockerSidebar.vue';
import DockerPanel from '/packages/client/modules/docker/ui/DockerPanel.vue';
import AgentUsageIndicator from '/packages/client/modules/agents-integration/usage/AgentUsageIndicator.vue';
import {usageRefreshMenuItem} from '/packages/client/modules/agents-integration/usage/usage-actions.ts';
import {agentUsageSummary} from '/packages/client/modules/agents-integration/_/usage-summary.ts';
import {iconFromSvg} from '/packages/client/modules/agents-integration/catalog/index.ts';
import {registerIcon} from '/packages/client/modules/ui/icons/registry.ts';
import {commandHostKey} from '/packages/client/modules/ui/commands/commands.ts';
const check=(value,label)=>{if(!value)throw new Error(label);};
const wait=async(condition,label)=>{const until=Date.now()+8000;while(!condition()){if(Date.now()>until)throw new Error(label);await fetch('/__tick');}};
const author={login:'tester',avatarUrl:''};
const calls=[];
const provider={async read(action,params){
  calls.push([action,params.number]);
  await fetch('/__tick');
  const item={title:action+' detail',number:1,state:'open',author,createdAt:'2026-10-07T00:00:00Z',htmlUrl:'',labels:[],body:'',reactions:[],category:{name:'General',emoji:''}};
  return {[action==='pull'?'pull':action]:item,comments:[],reviews:[],files:[]};
}};
registerWorkspaceProfile('reuse-fixture',{id:'test',layout:'editor',features:{},providers:{files:{...provider,assetUrl:()=>''},issues:provider,pulls:provider,discussions:provider}});
const commands=new Map();
const host={revision:ref(0),reportError:error=>{throw error;},createScope(){return{
 activate(){},dispose(){},registerCommand(command){commands.set(command.id,command);return()=>commands.delete(command.id);},
 describe(id,args){const command=commands.get(id);return command&&{...command,enabled:command.enabled?.(args)??true};},
 executeCommand(id,args){return Promise.resolve(commands.get(id).run(args));},resolveKeybinding(){}
}}};
const button=label=>[...document.querySelectorAll('#docker .docker-panel header button')].find(item=>item.textContent===label);
const sidebarRows=()=>document.querySelectorAll('#docker .docker-sidebar .row').length;
const panelRows=()=>document.querySelectorAll('#docker tbody tr').length;
let trackerApp,dockerApp,usageApp,state;
(async()=>{try{
 // Model races, errors and disposal are covered by tracker-detail.test.mjs.
 trackerApp=createApp({render:()=>h(IssueView,{projectId:'reuse-fixture',number:1})});
 trackerApp.mount('#tracker');
 await wait(()=>document.querySelector('#tracker h2')?.textContent.includes('issue detail'),'tracker view connects its provider');
 check(calls.at(-1)[0]==='issue'&&calls.at(-1)[1]==='1','tracker provider route');
 trackerApp.unmount();trackerApp=null;
 dockerApp=createApp({setup(){
  state=useDocker('reuse-fixture',{enabled:false,open(){},sidebar(){},async terminal(){}});
  state.snapshot.value={enabled:true,connected:true,context:'default',contexts:[],detectedFiles:[],binding:{context:'default',name:'project',files:[],profiles:[],envFiles:[]},containers:[
   {id:'own',project:'project',name:'own',state:'running',ports:[]},
   {id:'other',project:'other',name:'other',state:'running',ports:[]}
  ]};
  return()=>h('div',[h(DockerPanel),h(DockerSidebar)]);
 }});
 dockerApp.provide(commandHostKey,host);dockerApp.mount('#docker');
 check(sidebarRows()===1&&panelRows()===1,'initial project containers');
 button('Все контейнеры').click();await nextTick();
 check(panelRows()===2&&sidebarRows()===1,'all mode leaves sidebar project-scoped');
 state.snapshot.value.context='other-context';await nextTick();
 check(panelRows()===2&&sidebarRows()===0,'context mismatch hides bound project');
 button('Проект').click();await nextTick();
 check(panelRows()===0&&sidebarRows()===0,'project mode respects binding context');
 state.snapshot.value.binding=null;await nextTick();
 check(sidebarRows()===0&&panelRows()===0,'unbound project is empty');
 button('Все контейнеры').click();await nextTick();
 check(panelRows()===2&&sidebarRows()===0,'unbound all mode only shows panel containers');
 dockerApp.unmount();dockerApp=null;
 const originalFetch=window.fetch;
 const requests=[];
 let scenario='ready';
 const quota=(usedPercent,seconds,limited=false)=>({usedPercent,resetsAt:Date.now()/1000+seconds,limited});
 window.fetch=async(input,options)=>{
  const usageEndpoint=typeof input==='string'&&input.startsWith('/api/agent/usage/');
  if(!usageEndpoint)return originalFetch(input,options);
  requests.push(input);
  await originalFetch('/__tick');
  if(scenario==='failed')return new Response('',{status:503});
  if(scenario==='unavailable')return Response.json({status:'unavailable',windows:null,message:'Fixture unavailable',checkedAt:Date.now()});
  const windows={rolling:quota(20,3600),weekly:quota(40,86400),monthly:quota(10,7*86400),total:quota(20,7*86400),auto:quota(100,7*86400,true),api:quota(70,7*86400)};
  return Response.json({status:'ready',windows,checkedAt:Date.now()});
 };
 const weeklyWindow={name:'weekly',label:'Неделя',shortLabel:'нед',periodSeconds:604800};
 const pluginWindows=[{name:'total',label:'Всего',shortLabel:'вс',periodSeconds:30*86400},{name:'auto',label:'Авто',shortLabel:'авт',periodSeconds:30*86400},{name:'api',label:'API',shortLabel:'API',periodSeconds:30*86400}];
 const groupedWindows=[{name:'rolling',label:'5 часов',shortLabel:'5ч',group:'Gemini',periodSeconds:18000},{name:'weekly',label:'Неделя',shortLabel:'нед',group:'Gemini',periodSeconds:604800},{name:'total',label:'Всего',shortLabel:'мес',group:'Claude и GPT',groupShort:'Claude',periodSeconds:2592000}];
 const monthlyWindows=[{name:'rolling',label:'Модели Grok',shortLabel:'мес',group:'Модели Grok',groupShort:'Grok',periodSeconds:2592000},{name:'weekly',label:'Другие модели',shortLabel:'мес',group:'Другие модели',groupShort:'Другие',periodSeconds:2592000}];
 const adapters=[
  {id:'codex',windows:[weeklyWindow],rows:1,remaining:60},
  {id:'plugin',windows:pluginWindows,rows:3,remaining:80},
  {id:'grouped',windows:groupedWindows,rows:3,remaining:80},
  {id:'monthly',windows:monthlyWindows,rows:2,remaining:80},
 ];
 // One indicator for every agent: the endpoint and the labels are the only per-agent input.
 for(const adapter of adapters){
  const props={usageUrl:'/api/agent/usage/'+adapter.id,title:adapter.id,agentId:adapter.id,windows:adapter.windows};
  const endpoint='/api/agent/usage/'+adapter.id;
  for(scenario of ['ready',...(adapter.id==='plugin'?['unavailable','failed']:[])]){
   usageApp=createApp(AgentUsageIndicator,props);usageApp.provide(commandHostKey,host);usageApp.mount('#usage');
   const indicator=document.querySelector('#usage .usage-indicator');
   const tooltip=indicator.querySelector('[role="tooltip"]');
   const meter=()=>indicator.querySelector(':scope > .quota-bar');
   check(indicator.getAttribute('aria-describedby')===tooltip.id,adapter.id+' tooltip association');
   check(tooltip.textContent.includes('Загрузка'),adapter.id+' loading text');
   await wait(()=>requests.at(-1)===endpoint&&!tooltip.textContent.includes('агрузка'),adapter.id+' polling result');
   check(indicator.tagName==='BUTTON',adapter.id+' interaction semantics');
   if(scenario==='ready'){
    check(meter().getAttribute('aria-valuenow')===String(adapter.remaining),adapter.id+' remaining');
    check(tooltip.querySelectorAll('.quota-row').length===adapter.rows,adapter.id+' tooltip rows');
    if(adapter.id==='grouped'){
     check(meter().textContent.includes('Gemini 5ч'),adapter.id+' grouped prefix');
     check(tooltip.querySelectorAll('.quota-group').length===2,adapter.id+' quota groups');
     check(tooltip.querySelector('.quota-group').textContent==='Gemini',adapter.id+' group name');
    }
    if(adapter.id==='monthly'){
     check(meter().textContent.startsWith('Grok ·'),adapter.id+' group prefix without a repeated period');
     check(tooltip.querySelectorAll('.quota-group').length===2,adapter.id+' monthly quota groups');
    }
    indicator.focus();await nextTick();
    check(document.activeElement===indicator,adapter.id+' focusable');
    check(getComputedStyle(tooltip).visibility==='visible',adapter.id+' tooltip on focus');
    check(tooltip.getBoundingClientRect().top>=0,adapter.id+' tooltip stays in viewport');
    check(agentUsageSummary[adapter.id].remaining===adapter.remaining,adapter.id+' shared summary');
    const cycle=commands.get('ide.'+adapter.id+'.usage.window.cycle');
    check(cycle.title&&cycle.description,adapter.id+' cycle command description');
    const refresh=commands.get('ide.'+adapter.id+'.usage.refresh');
    check(refresh.title&&refresh.description,adapter.id+' refresh command description');
    await refresh.run();
    check(requests.at(-1)===endpoint+'?fresh=1',adapter.id+' refresh forces a read');
    const cycledBefore=requests.length;
    indicator.click();await nextTick();
    if(adapter.id==='plugin'){
     check(indicator.getAttribute('aria-label').includes('Авто'),adapter.id+' click cycles correct window');
     check(meter().classList.contains('tone-over')&&tooltip.querySelector('.exhausted'),adapter.id+' exhausted window');
     check(indicator.querySelector('.usage-icon svg path'),adapter.id+' svg icon draws a path');
    }else if(adapter.id==='grouped'){
     check(meter().getAttribute('aria-valuenow')==='60',adapter.id+' click cycles to the next window');
    }else if(adapter.id==='monthly'){
     check(meter().textContent.startsWith('Другие ·'),adapter.id+' click names the other monthly quota');
    }else{
     check(meter().getAttribute('aria-valuenow')==='60',adapter.id+' single window never changes');
    }
    check(requests.length===cycledBefore,adapter.id+' cycle does not refetch');
   }else{
    check(!meter().hasAttribute('aria-valuenow')&&tooltip.querySelectorAll('.quota-row').length===0,adapter.id+' unavailable meter');
    check(tooltip.textContent.includes(scenario==='failed'?'Не удалось':'Fixture unavailable'),adapter.id+' failure text');
   }
   usageApp.unmount();usageApp=null;
   check(!agentUsageSummary[adapter.id],adapter.id+' summary cleanup');
  }
 }
 document.getElementById('result').textContent='PASS';
}catch(error){document.getElementById('result').textContent='FAIL: '+error.stack;}
finally{trackerApp?.unmount();dockerApp?.unmount();usageApp?.unmount();}})();
</script>`;

test.concurrent(
  "Shared tracker, Docker and agent quota components preserve provider behavior",
  { skip: !chromium, timeout: 60000, retry: 2 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/__reuse_test": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    const dump = (path) => browser.result(fixture.url(path));
    expect(await dump("/__reuse_test")).toBe("PASS");
  },
);
