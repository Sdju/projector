import { expect } from "vite-plus/test";
import { browserTest } from "../../../tests/fixtures/browser-test.mjs";
import { chromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html>
<html lang="ru">
<head><link rel="icon" href="data:,"><style>
  .host { width: 320px; height: 180px; overflow: hidden; }
  .kept-panel { height: 100%; }
  .content { display: block; height: 180px; overflow: auto; }
  .spacer { height: 900px; flex-shrink: 0; }
</style></head>
<body>
  <div id="one" class="host"></div><div id="two" class="host"></div><div id="three" class="host"></div>
  <div id="app"></div><pre id="result">WAITING</pre>
  <script type="module">
    import { createApp, h, nextTick, ref } from 'vue';
    import KeptPanel from '/packages/client/modules/workspace/ui/KeptPanel.vue';
    const target = ref(document.getElementById('one'));
    const Content = {
      props: { projectId: { type: String, required: true } },
      setup: (props) => () => h('div', { class: 'content', 'data-project-id': props.projectId }, [
        h('input', { id: 'draft' }),
        h('div', { class: 'spacer' }),
      ]),
    };
    const app = createApp({
      render: () => h(KeptPanel, {
        id: 'settings', to: target.value, component: Content, viewProps: { projectId: 'scroll-test' },
      }),
    });
    app.mount('#app');
    window.fixture = {
      ready: true,
      scroll: (top) => new Promise(resolve => {
        const content = document.querySelector('.content');
        content.addEventListener('scroll', () => resolve(content.scrollTop), { once: true });
        content.scrollTop = top;
      }),
      move: async (id) => {
        target.value = id ? document.getElementById(id) : null;
        await nextTick();
      },
      read: () => ({
        top: document.querySelector('.content').scrollTop,
        draft: document.getElementById('draft').value,
      }),
    };
    document.getElementById('result').textContent = 'PASS';
  </script>
</body></html>`;

const workspaceTest = browserTest(() => ({
  pages: {
    "/__tab_scroll": html,
    "/__file_scroll": filesHtml,
    "/workspace": workspaceHtml,
    "/restore-canvas": workspaceHtml.replace("persist: false", "persist: true"),
    "/framed": framedPage,
  },
  responses: [
    { equals: "/api/ide/keybindings", type: "application/json", body: '{"bindings":[]}' },
    { startsWith: "/api/agent/jobs", type: "application/json", body: '{"jobs":[]}' },
    {
      startsWith: "/api/projects/browser-tab-test/canvases/11111111-1111-1111-1111-111111111111",
      type: "application/json",
      body: JSON.stringify({
        id: "11111111-1111-1111-1111-111111111111",
        title: "Сеанс",
        revision: 2,
        blocks: [{ type: "text", id: "content", text: "Восстановлено" }],
      }),
    },
    { startsWith: "/api/", type: "application/json", body: "{}" },
  ],
}));

workspaceTest(
  "kept tabs restore nested scroll after teleporting between panel hosts",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    await browser.open(fixture.url("/__tab_scroll"));
    expect(await browser.evaluate("document.querySelector('.content').dataset.projectId")).toBe(
      "scroll-test",
    );
    await browser.evaluate("document.getElementById('draft').value = 'черновик'");
    expect(await browser.evaluate("window.fixture.scroll(240)")).toBe(240);
    await browser.evaluate("window.fixture.move(null)");
    await browser.evaluate("window.fixture.move('two')");
    expect(await browser.evaluate("window.fixture.read()")).toStrictEqual({
      top: 240,
      draft: "черновик",
    });

    expect(await browser.evaluate("window.fixture.scroll(360)")).toBe(360);
    // Verify the appendChild fallback also restores scroll when moveBefore is unavailable.
    await browser.evaluate(
      "Object.defineProperty(document.getElementById('three'), 'moveBefore', { value: undefined })",
    );
    await browser.evaluate("window.fixture.move('three')");
    expect(await browser.evaluate("window.fixture.read()")).toStrictEqual({
      top: 360,
      draft: "черновик",
    });
  },
);

const workspaceHtml = `<!doctype html>
<html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><style>#app { display: flex; flex-direction: column; height: 100dvh }</style></head>
<body><div id="app"></div><script type="module">
  import '/packages/client/app/styles.css';
  import { createApp, h } from 'vue';
  import { createMemoryHistory, createRouter } from 'vue-router';
  import { provideIdeCommands } from '/packages/client/modules/ide/index.ts';
  import ProjectWorkspace from '/packages/client/modules/workspace/ui/ProjectWorkspace.vue';
  import { registerWorkspaceProfile } from '/packages/client/modules/workspace-api/index.ts';

  import {answerCanvas} from '/packages/client/modules/chat/index.ts';
  window.answerCanvas=answerCanvas;
  import {registerBuiltinWidgets} from '/packages/client/app/widgets.ts';
  registerBuiltinWidgets();
  const projectId = 'browser-tab-test';
  registerWorkspaceProfile(projectId, {
    id: 'fixture', layout: 'editor',
    features: { terminals: false, docker: false, agent: false, settings: false, persist: false, externalFiles: false },
    providers: { files: {
      assetUrl: (path) => path,
      read: async (action, params) => action === 'file' && params.path === 'src/main.ts'
        ? { content: '// source\\nconst canvasLinkTarget = 42;' }
        : { entries: [] },
    } },
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }],
  });
  await router.push('/');
  createApp({ setup() {
    const { api } = provideIdeCommands();
    window.fixture = {
      ready: true,
      run: (command, args) => api.executeCommand(command, args, { scope: 'editor:' + projectId }),
    };
    return () => [h('header', { id: 'header-tools' }), h(ProjectWorkspace, { projectId })];
  } }).use(router).mount('#app');
</script></body></html>`;

const framedPage = `<!doctype html>
<style>body { min-height: 2000px }</style>
<input id="draft"><script>
  const documentId = crypto.randomUUID();
  const field = document.querySelector('input');
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data?.browserTabProbe) return;
    if (typeof event.data.draft === 'string') {
      field.value = event.data.draft;
      scrollTo(0, 240);
    }
    parent.postMessage({ documentId, draft: field.value, scroll: scrollY }, '*');
  });
</script>`;

workspaceTest.for([1200, 390])(
  "browser tabs retain the iframe document after switching at viewport width %d",
  { skip: !chromium, timeout: 45000 },
  async (width, { session: { fixture, browser } }) => {
    await browser.viewport(width);
    await browser.open(fixture.url("/workspace"));
    const url = fixture.url("/framed");
    await browser.evaluate(
      `fixture.run('ide.workbench.browser.navigate', { url: ${JSON.stringify(url)} })`,
    );
    await expect
      .poll(() =>
        browser.evaluate(`document.querySelector('[data-panel^="browser:"]')?.dataset.panel`),
      )
      .toBeTruthy();
    const panelId = await browser.evaluate(
      `document.querySelector('[data-panel^="browser:"]')?.dataset.panel`,
    );
    const frame = `[data-panel=${JSON.stringify(panelId)}] iframe`;
    const visible = () =>
      browser.evaluate(
        `Boolean(document.querySelector(${JSON.stringify(frame)})?.checkVisibility({visibilityProperty: true}))`,
      );
    await browser.evaluate(`window.probe = (draft) => new Promise((resolve) => {
      const source = document.querySelector(${JSON.stringify(frame)})?.contentWindow;
      if (!source) return resolve(null);
      const listener = (event) => {
        if (event.source !== source || !event.data?.documentId) return;
        cleanup();
        resolve(event.data);
      };
      const cleanup = () => { clearTimeout(timeout); removeEventListener('message', listener); };
      const timeout = setTimeout(() => { cleanup(); resolve(null); }, 250);
      addEventListener('message', listener);
      source.postMessage({ browserTabProbe: true, draft }, '*');
    })`);
    await expect
      .poll(() => browser.evaluate("probe('черновик')"))
      .toMatchObject({ draft: "черновик", scroll: 240 });
    const initial = await browser.evaluate("probe()");
    await browser.evaluate("fixture.run('ide.workbench.browser.open')");
    await expect.poll(visible).toBe(false);
    const tab = `${width < 700 ? ".pick-item" : "[role=tab]"}[title=${JSON.stringify(url)}]`;
    if (width < 700) {
      await browser.click(".mobile-dock .editor .picker-button");
    }
    await expect
      .poll(() => browser.evaluate(`!!document.querySelector(${JSON.stringify(tab)})`))
      .toBe(true);
    await browser.click(tab);
    await expect.poll(() => browser.evaluate("probe()")).toEqual(initial);
    expect(await visible()).toBe(true);
    expect(browser.errors).toEqual([]);
  },
);

const filesHtml = `<!doctype html>
<html lang="ru">
<head><link rel="icon" href="data:,"><style>#app { display: flex; height: 320px; }</style></head>
<body><div id="app"></div><pre id="result">WAITING</pre><script type="module">
  import { createApp, h, nextTick, ref } from 'vue';
  import '/packages/client/app/styles.css';
  import FilePanel from '/packages/client/modules/workspace/ui/FilePanel.vue';
  const visible = ref(true);
  const kind = ref('code');
  const files = {
    code: { key: 'code', path: 'large.js', content: Array.from({length: 300}, (_, i) => 'const value' + i + ' = ' + i).join('\\n') },
    markdown: { key: 'markdown', path: 'large.md', content: Array.from({length: 100}, (_, i) => '## Раздел ' + i + '\\n\\nТекст раздела.').join('\\n\\n') },
  };
  const app = createApp({ render: () => visible.value
    ? h(FilePanel, { key: kind.value, file: files[kind.value], projectId: 'test', revision: 0 })
    : h('div') });
  app.provide(Symbol.for('projector.workspace-tabs'), { views: {}, types: { get: () => undefined } });
  app.provide(Symbol.for('projector.tab-host'), {});
  app.mount('#app');
  window.fixture = {
    ready: true,
    hide: async () => { visible.value = false; await nextTick(); },
    show: async (next) => { kind.value = next; visible.value = true; await nextTick(); },
    saved: (next) => files[next].scroll,
  };
  document.getElementById('result').textContent = 'PASS';
</script></body></html>`;

workspaceTest(
  "file tabs save and restore CodeMirror and Markdown scroll across a real remount",
  { skip: !chromium, timeout: 60000 },
  async ({ session: { fixture, browser } }) => {
    await browser.open(fixture.url("/__file_scroll"));
    for (const { kind, selector, top } of [
      { kind: "code", selector: ".cm-scroller", top: 480 },
      { kind: "markdown", selector: ".visual-markdown", top: 520 },
    ]) {
      await browser.evaluate(`window.fixture.show(${JSON.stringify(kind)})`);
      const element = `document.querySelector(${JSON.stringify(selector)})`;
      await expect
        .poll(() => browser.evaluate(`${element}?.scrollHeight - ${element}?.clientHeight`), {
          timeout: 8000,
        })
        .toBeGreaterThanOrEqual(top);
      await browser.evaluate("document.fonts.ready.then(() => true)");
      await browser.evaluate(`${element}.scrollTop = ${top}`);
      await expect
        .poll(() =>
          browser.evaluate(
            `Object.values(window.fixture.saved(${JSON.stringify(kind)}) ?? {})
                .flat().some((position) => position.top === ${top})`,
          ),
        )
        .toBe(true);

      await browser.evaluate("window.fixture.hide()");
      expect(await browser.evaluate(`Boolean(${element})`)).toBe(false);
      await browser.evaluate(`window.fixture.show(${JSON.stringify(kind)})`);
      // The editors can move the restored pixel offset when they lay out their contents.
      await expect.poll(() => browser.evaluate(`${element}?.scrollTop`)).toBeGreaterThan(0);
    }
  },
);

workspaceTest(
  "canvas commands open one live tab and update its readout",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    await browser.open(fixture.url("/workspace"));
    await browser.evaluate(`{
 const original=window.fetch;
 let doc;
 window.fetch=async(url,init)=>{
 if(!String(url).includes('/canvases'))return original(url,init);
 if(init.method==='POST')doc={...JSON.parse(init.body),id:crypto.randomUUID(),revision:1};
 if(init.method==='PUT')doc={...doc,revision:2,blocks:JSON.parse(init.body).upsert};
 return Response.json(doc);
 };
 }`);
    await browser.evaluate(
      `fixture.run('ide.canvas.create',{title:'План',blocks:[{id:'a',type:'text',text:'<b>Первый</b>'}]}).then(doc=>window.canvasId=doc.id)`,
    );
    const content = () => browser.evaluate("document.querySelector('article.canvas')?.innerText");
    await expect.poll(content).toContain("<b>Первый</b>");
    await browser.evaluate(
      `fixture.run('ide.canvas.patch',{canvasId,baseRevision:1,upsert:[{id:'a',type:'steps',items:[{title:'Проверено',done:true}]}]})`,
    );
    await expect.poll(content).toContain("Проверено");
    await browser.evaluate("fixture.run('ide.canvas.open',{canvasId})");
    expect(await browser.evaluate("document.querySelectorAll('article.canvas').length")).toBe(1);
    expect(
      await browser.evaluate(
        "fixture.run('ide.workbench.tab.read',{id:'canvas:'+canvasId}).then(r=>r.text)",
      ),
    ).toContain("Проверено");
    const text =
      '# Виджет\n[Код](src/main.ts#L2)\n![пример](/api/agent/attachments/example)\n\n<script>return {counter:ref(2)}</script>\n<Card><button id="count" @click="counter++">{{counter}}</button></Card>';
    await browser.evaluate(`(async()=>{
     const previous=window.fetch;
     window.fetch=(url,init)=>String(url).endsWith("/example")?Promise.resolve(new Response(new Blob(["image"],{type:"image/png"}))):previous(url,init);
     const doc=await answerCanvas("browser-tab-test","chat",{id:"turn",text:${JSON.stringify(text)}});
     window.saved=await fixture.run("ide.canvas.create",doc);
    })()`);
    expect(await browser.evaluate("saved.data.origin")).toMatchObject({
      turnId: "turn",
      chat: "chat",
    });
    await expect
      .poll(() => browser.evaluate('document.querySelector("#count")?.textContent'))
      .toBe("2");
    await browser.click("#count");
    await expect
      .poll(() => browser.evaluate('document.querySelector("#count")?.textContent'))
      .toBe("3");
    expect(
      await browser.evaluate("saved.blocks[0].images['/api/agent/attachments/example']"),
    ).toMatch(/^data:image/);
    await browser.click("article.canvas a[data-chat-file]");
    await expect
      .poll(() => browser.evaluate("document.body.innerText"))
      .toContain("canvasLinkTarget");
  },
);

workspaceTest.for([1120, 390])(
  "canvas catalog manages documents at width %d",
  { skip: !chromium, timeout: 45000 },
  async (width, { session: { fixture, browser } }) => {
    await browser.viewport(width);
    await browser.open(fixture.url("/workspace"));
    await browser.evaluate(`{
 const original=window.fetch;
 let doc;
 window.fetch=async(url,init)=>{
 if(!String(url).includes('/canvases'))return original(url,init);
 const body=JSON.parse(init.body||'{}');
 if(url.endsWith('/history'))return Response.json([{revision:1,title:"План",runs:{}}]);
 if(body.action==="rollback")body.title="План";
 if(init.method==='POST')doc={...body,id:crypto.randomUUID(),revision:1};
 if(init.method==='PUT')doc={...doc,title:body.title??doc.title,archived:body.action==='archive',revision:doc.revision+1};
 return Response.json(url.endsWith('/canvases')&&!init.method?(doc?[doc]:[]):doc);
 };
 }`);
    const catalog = () => browser.evaluate("fixture.run('ide.canvas.catalog')");
    const click = (action) =>
      browser.click('.canvas-catalog [data-command="ide.canvas.' + action + '"]', { stable: true });
    const fill = async (selector, value) =>
      browser.evaluate(
        `{const i=document.querySelector('.canvas-catalog '+${JSON.stringify(selector)});i.value=${JSON.stringify(value)};i.dispatchEvent(new Event('input',{bubbles:true}));}`,
      );
    const content = () => browser.evaluate("document.querySelector('.canvas-catalog')?.innerText");
    if (width > 600) await browser.click('[data-command="ide.canvas.catalog"]');
    else await catalog();
    await expect.poll(content).toContain("Создайте");
    await fill("input", "План");
    await click("create");
    await expect
      .poll(() =>
        browser.evaluate("document.querySelector('article.canvas')?.getAttribute('aria-label')"),
      )
      .toBe("План");
    await catalog();
    await expect.poll(content).toContain("План");
    await fill(".record input", "Релиз");
    await click("rename");
    await expect.poll(content).toContain("Релиз");
    expect(
      await browser.evaluate(
        "document.querySelector('.canvas-catalog').scrollWidth<=document.querySelector('.canvas-catalog').clientWidth",
      ),
    ).toBe(true);
    await click("archive");
    await expect.poll(content).toContain("Восстановить");
    await click("restore");
    await expect.poll(content).toContain("Версия 4");
    await click("history");
    await expect.poll(content).toContain("Вернуть версию 1");
    await click("rollback");
    await expect.poll(content).toContain("Версия 5");
    expect(await content()).toContain("План");
    await click("open");
    await expect
      .poll(() =>
        browser.evaluate("!!document.querySelector('article.canvas')?.getClientRects().length"),
      )
      .toBe(true);
    await expect
      .poll(() =>
        browser.evaluate("document.querySelector('article.canvas')?.getAttribute('aria-label')"),
      )
      .toBe("План");
  },
);

workspaceTest.for([1120, 390])(
  "Canvas renders only agent-defined controls and dispatches workflow input at width %d",
  { skip: !chromium, timeout: 45000 },
  async (width, { session: { fixture, browser } }) => {
    await browser.viewport(width);
    await browser.open(fixture.url("/workspace"));
    await browser.evaluate(`{
 const original=window.fetch;
 const id=crypto.randomUUID();
 window.doc={title:'Служебный заголовок',id,revision:1,blocks:[{id:'a',type:'text',text:'Первая версия'}]};
 window.reads=0;window.requests=[];
 window.change=(projectId='browser-tab-test',revision=doc.revision)=>window.dispatchEvent(new CustomEvent('projector:canvas-changed',{detail:{projectId,id,revision}}));
 window.fetch=async(url,init)=>{
 if(String(url).includes('/canvases')){reads++;return Response.json(doc)}
 if(String(url).includes('/workflows/runs')){
 if(init.method==='POST')requests.push(JSON.parse(init.body));
 return Response.json({run:{id:'run1',steps:[],status:'done',output:'Готово'}});
 }
 return original(url,init);
 };
 }`);
    await browser.evaluate("fixture.run('ide.canvas.open',{canvasId:doc.id})");
    const content = () => browser.evaluate("document.querySelector('article.canvas')?.innerText");
    const controls = () =>
      browser.evaluate(
        "document.querySelectorAll('article.canvas [data-command],article.canvas .rich-input,article.canvas input:not([type=file]),article.canvas textarea,article.canvas select').length",
      );
    await expect.poll(content).toBe("Первая версия");
    expect(await controls()).toBe(0);
    await browser.evaluate('reads=0;change("other",2);change()');
    await browser.evaluate("new Promise(resolve=>setTimeout(resolve,120))");
    expect(await browser.evaluate("reads")).toBe(0);
    await browser.evaluate(`doc.blocks=[
 {id:'group',type:'group',layout:'columns',children:['info','action']},
 {id:'action',type:'workflow',workflowId:'user/demo',label:'Рассчитать',fields:[{name:'topic',type:'text',label:'Тема',required:true}],input:{level:2},showResult:true},
 {id:'info',type:'heading',text:'Оценка'}];doc.revision++;change();change()`);
    await expect.poll(content).toContain("Рассчитать");
    expect(await browser.evaluate("reads")).toBe(1);
    expect(await controls()).toBe(2);
    const submit = () => browser.click('article.canvas [data-command="ide.canvas.workflow.run"]');
    await submit();
    expect(await browser.evaluate("requests.length")).toBe(0);
    await browser.evaluate(
      `{const editor=document.querySelector('article.canvas .cm-content');editor.focus();document.execCommand('insertText',false,'Отчёт');doc.blocks[2].text='Новая оценка';doc.revision++;window.dispatchEvent(new Event('projector:events-open'))}`,
    );
    await expect.poll(content).toContain("Новая оценка");
    await submit();
    await expect.poll(content).toContain("Готово");
    expect(await browser.evaluate("requests")).toEqual([
      {
        projectId: "browser-tab-test",
        canvas: { id: await browser.evaluate("doc.id"), blockId: "action", baseRevision: 3 },
        workflowId: "user/demo",
        input: { level: 2, topic: "Отчёт" },
      },
    ]);
    expect(await controls()).toBe(2);
    await browser.evaluate("doc.blocks=[{id:'end',type:'text',text:'Конец'}];doc.revision++");
    await submit();
    await expect.poll(content).toBe("Конец");
    expect(await controls()).toBe(0);
    expect(await browser.evaluate("requests.length")).toBe(1);
  },
);

workspaceTest(
  "Canvas passes the exact chat answer and form to another role without clobbering concurrent edits",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    await browser.open(fixture.url("/workspace"));
    await browser.evaluate(`(async()=>{
 const {registerBuiltinClientAgents}=await import('/packages/client/app/agents.ts');
 registerBuiltinClientAgents();
 const {registerChat,chatFlowGroup,useAgent}=await import('/packages/client/modules/agent-core/index.ts');
 const projectId='browser-tab-test';
 const original=window.fetch;
 window.jobs=[];window.prompts=[];
 window.doc={id:crypto.randomUUID(),title:'Проверка',revision:1,blocks:[
 {id:'action',type:'agent',executor:{chat:projectId},label:'Спросить',target:'out',prompt:'Подготовь план',fields:[{type:'text',name:'topic',label:'Тема',required:true}]},
 {id:'out',type:'text',text:'Исходный контекст'},
 {id:'panel',type:'group',layout:'card',title:'Подготовка релиза',children:['action','out']}]};
 window.fetch=async(url,init={})=>{
 if(String(url).includes('/canvases')){
 if(init.method==='PUT'){
 const change=JSON.parse(init.body);
 if(change.baseRevision!==doc.revision)return Response.json({error:'stale'},{status:409});
 doc.blocks[1]=change.upsert[0];doc.revision++;
 }
 return Response.json(doc);
 }
 if(String(url).startsWith('/api/agent/history/'))return Response.json({turns:[]});
 if(url==='/api/agent'){
 const body=JSON.parse(init.body);
 if(body.stream)return new Response(null,{status:409});
 prompts.push(body);
 return new Response('event: text\\ndata: {"text":"План из чата — проверить сборку и опубликовать релиз."}\\n\\nevent: done\\ndata: {}\\n\\n');
 }
 if(url==='/api/agent/roles')return Response.json({roles:[{id:'review',name:'Review',kind:'chat',agent:'codex',selection:{}}]});
 const job={projectId,id:'aaaaaaaaaaaa',status:'running',rev:1,backend:'codex',task:'Review',pending:[],files:[]};
 if(url==='/api/agent/jobs'&&init.method==='POST'){
 jobs.push(JSON.parse(init.body));return Response.json({job});
 }
 if(String(url).startsWith('/api/agent/jobs/aaaaaaaaaaaa')){
 if(!String(url).includes('wait='))return Response.json({job});
 if(jobs.length===3)return Response.json({job:{...job,status:'error',error:'Сбой исполнителя',result:'Частичный ответ'}});
 if(jobs.length===2){doc.blocks[1].text='Свежая версия';doc.revision++}
 return Response.json({job:{...job,status:'done',result:'Ревью завершено. Добавьте проверку отката перед публикацией.'}});
 }
 return original(url,init);
 };
 const chat=useAgent(projectId);
 registerChat({projectId,key:chat.key,visible:()=>false,busy:()=>chat.busy.value,turns:()=>chat.turns.value,...chatFlowGroup(chat,{})});
 await fixture.run('ide.canvas.open',{canvasId:doc.id});
 })()`);
    const content = () => browser.evaluate("document.querySelector('article.canvas')?.innerText");
    const submit = () => browser.click('article.canvas [data-command="ide.canvas.agent.run"]');
    await expect.poll(content).toContain("Исходный контекст");
    await browser.evaluate(
      `{const editor=document.querySelector('article.canvas .cm-content');editor.focus();document.execCommand('insertText',false,'Релиз')}`,
    );
    await submit();
    await expect.poll(content).toContain("План из чата — проверить сборку и опубликовать релиз.");
    expect(await browser.evaluate("prompts[0].message")).toContain("Исходный контекст");
    await browser.evaluate(
      "doc.blocks[0].executor={role:'review'};doc.blocks[0].label='Ревью';doc.revision++;window.dispatchEvent(new Event('projector:events-open'))",
    );
    await expect.poll(content).toContain("Ревью");
    await submit();
    await expect
      .poll(content)
      .toContain("Ревью завершено. Добавьте проверку отката перед публикацией.");
    const task = await browser.evaluate("jobs[0].task");
    expect(task).toContain("План из чата — проверить сборку и опубликовать релиз.");
    expect(task).toContain("Релиз");
    await submit();
    await expect.poll(content).toContain("Свежая версия");
    await expect.poll(content).toContain("Ответ остался у исполнителя");
    await submit();
    await expect.poll(content).toContain("Сбой исполнителя");
    expect(await content()).toContain("Свежая версия");
    expect(await browser.evaluate("doc.revision")).toBe(5);
  },
);

workspaceTest(
  "Canvas restores pending workflow after reload and answers without another launch",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    const id = "d0428067-c222-42bb-8300-01fdda00c877";
    const open = async (restored) => {
      await browser.open(fixture.url("/workspace"));
      await browser.evaluate(`{
 const original=window.fetch;
 const doc={id:'${id}',title:'Ревью',revision:2,runs:{go:'abc123'},blocks:[
 {type:'group',id:'review',layout:'card',title:'Проверка изменений',children:['summary','result','go']},
 {type:'text',id:'result',text:'**literal**'},
 {type:'text',id:'summary',text:'Проверка завершена. Осталось согласовать исправления.'},
 {type:'workflow',id:'go',workflowId:'user/review',label:'Запустить проверку',showRun:true,showResult:true,showAsk:true}]};
 window.posts=[];
 let run={id:'abc123',steps:[],rev:5,status:'needs-user',pending:{stepId:'apply',createdAt:1,prompt:'Как поступить с замечаниями?',options:[{id:'fix',label:'Исправить'},{id:'skip',label:'Оставить как есть'}]}};
 if(!${restored}){delete doc.runs;doc.revision=1}
 window.fetch=async(url,init={})=>{
 if(String(url).includes('/canvases'))return Response.json(doc);
 if(String(url).includes('/workflows/runs')){
 if(init.method==='POST'){
 posts.push(JSON.parse(init.body));
 if(String(url).endsWith('/answer'))run={id:'abc123',steps:[],status:'done',rev:6,output:'Исправления согласованы'};
 }
 return Response.json({run});
 }
 return original(url,init);
 };
 }`);
      await browser.evaluate("fixture.run('ide.canvas.open',{canvasId:'" + id + "'})");
    };
    const content = () => browser.evaluate("document.querySelector('article.canvas')?.innerText");
    await open(false);
    await expect.poll(content).toContain("Запустить проверку");
    await browser.click('article.canvas [data-command="ide.canvas.workflow.run"]');
    await expect.poll(content).toContain("Исправить");
    expect(await browser.evaluate("posts.length")).toBe(1);
    await open(true);
    await expect.poll(content).toContain("Исправить");
    expect(await content()).toContain("**literal**");
    expect(await content()).not.toContain("Итог задачи");
    expect(
      await browser.evaluate(
        `document.querySelector('article.canvas [data-command="ide.workflow.run.open"]').matches(':enabled')`,
      ),
    ).toBe(true);
    await browser.evaluate("window.dispatchEvent(new Event('projector:events-open'))");
    await browser.click('article.canvas [data-command="ide.canvas.workflow.answer"]');
    await expect.poll(content).toContain("Исправления согласованы");
    expect(await browser.evaluate("posts")).toEqual([{ value: "fix", rev: 5 }]);
    expect(await content()).not.toContain("Оставить как есть");
  },
);

workspaceTest(
  "Canvas task opens the bound block from Workflow and restores its exclusive answer and diff",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    const id = "d0428067-c222-42bb-8300-01fdda00c877";
    async function load() {
      await browser.open(fixture.url("/workspace"));
      await browser.evaluate(`{
 const original=window.fetch;
 const id='${id}';
 const doc={id,title:"Task",revision:2,runs:{go:"ab1234567890"},blocks:[
 {type:"text",id:"before",text:"Before\\n".repeat(100)},
 {type:"workflow",id:"go",workflowId:"user/task",label:"Start",showAsk:true}]};
 window.posts=[];
 const run={id:"ab1234567890",projectId:"browser-tab-test",workflowTitle:"Task",workflowId:"user/task",steps:[],createdAt:1,rev:5,canvas:{id,blockId:"go",exclusive:true},taskWorktree:{id:"12345678",branch:"projector/12345678"},status:"needs-user",pending:{stepId:"confirm",createdAt:1,prompt:"Allow?\\nbash\\n$ sed -n 1,80p packages/client/modules/ui/icons/registry.ts",confirm:true,judge:{score:3,label:"умеренный",reason:"Проверьте команду",confidence:"medium"},options:[{id:"yes",label:"Да"},{id:"no",label:"Нет"}]}};
 window.fetch=async(url,init={})=>{
 if(String(url).includes('/canvases'))return Response.json(doc);
 if(String(url).includes('/workflows/runs/')){
 if(!run.steps.length)run.steps=[{id:'review',label:'Ревью 1',kind:'step',status:'done',startedAt:1,endedAt:2,output:'FIX: проверка'},
 {id:'confirm',label:'Разрешение',kind:'ask',status:run.status,startedAt:2,input:{prompt:run.pending.prompt,options:run.pending.options}}];
 if(init.method==="POST"){
 if(!url.endsWith("/canvas"))throw Error("wrong endpoint");
 const body=JSON.parse(init.body);
 posts.push(body);
 if(body.action==="diff")return Response.json({patch:"+draft",files:["draft.md"]});
 delete run.pending;run.status="done";run.endedAt=2;run.rev++;run.output={approved:false};
 run.steps[1].status="done";run.steps[1].output="yes";
 run.steps.push({id:"fix",kind:"step",label:"Исправление 2",status:"done",startedAt:3});
 }
 return Response.json({run});
 }
 return original(url,init);
 };
 }`);
    }
    await load();
    await browser.evaluate("fixture.run('ide.workflow.run.open',{runId:'ab1234567890'})");
    const click = (command) => browser.click('[data-command="' + command + '"]');
    await expect
      .poll(() => browser.evaluate("document.body.innerText"))
      .toContain("Перейти к задаче на Canvas");
    await click("ide.canvas.open");
    await expect
      .poll(() => browser.evaluate("document.activeElement.matches('article.canvas form')"))
      .toBe(true);
    await load();
    await browser.evaluate("fixture.run('ide.canvas.open',{canvasId:'" + id + "'})");
    await expect.poll(() => browser.evaluate("document.body.innerText")).toContain("Allow?");
    await expect
      .poll(() =>
        browser.evaluate("document.querySelector('.execution .is-selected')?.dataset.stepId"),
      )
      .toBe("confirm");
    expect(
      await browser.evaluate(`(() => {
      const q=document.querySelector("article.canvas .question");
      const buttons=q.querySelectorAll("button");
      return [q.innerText.includes("Проверьте команду"),
        buttons[0].offsetTop===buttons[1].offsetTop,
        q.getBoundingClientRect().bottom<=document.querySelector(".execution").getBoundingClientRect().top,
        document.querySelector("article.canvas").innerText.split("Allow?").length-1];
    })()`),
    ).toEqual([true, true, true, 1]);
    await browser.click('.execution [data-step-id="review"]');
    await expect
      .poll(() =>
        browser.evaluate("document.querySelector('.execution .is-selected')?.dataset.stepId"),
      )
      .toBe("review");
    await browser.click('.execution [data-step-id="confirm"]');
    await click("ide.canvas.workflow.answer");
    await expect
      .poll(() => browser.evaluate("document.body.innerText"))
      .toContain("Принять изменения");
    await expect
      .poll(() => browser.evaluate("document.querySelector('.execution')?.innerText"))
      .toContain("Черновик");
    expect(await browser.evaluate("document.querySelector('.execution')?.innerText")).toContain(
      "Ревью 1 → Исправление 2",
    );
    await click("ide.canvas.workflow.step");
    await expect
      .poll(() =>
        browser.evaluate("document.querySelector('.execution .is-selected')?.dataset.stepId"),
      )
      .toBe("fix");
    const question = '.execution [data-step-id="confirm"]';
    const hasQuestion = () =>
      browser.evaluate("!!document.querySelector(" + JSON.stringify(question) + ")");
    expect(await hasQuestion()).toBe(false);
    await click("ide.canvas.workflow.toggleAskNodes");
    await browser.click(question);
    await expect
      .poll(() =>
        browser.evaluate("document.querySelector('.execution .is-selected')?.dataset.stepId"),
      )
      .toBe("confirm");
    await click("ide.canvas.workflow.toggleAskNodes");
    await expect.poll(hasQuestion).toBe(false);
    await browser.click(".execution summary");
    expect(
      await browser.evaluate('document.querySelector(".execution .history")?.innerText'),
    ).toContain("Да");
    await click("ide.canvas.worktree.diff");
    await expect.poll(() => browser.evaluate("document.body.innerText")).toContain("+draft");
    expect(await browser.evaluate("posts")).toEqual([
      { action: "answer", value: "yes", rev: 5, canvasId: id, blockId: "go" },
      { action: "diff", worktreeId: "12345678", canvasId: id, blockId: "go" },
    ]);
  },
);

workspaceTest(
  "Canvas restores the active document after a fresh workspace mount",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    const url = fixture.url("/restore-canvas");
    await browser.open(url);
    await browser.evaluate(
      "fixture.run('ide.canvas.open',{canvasId:'11111111-1111-1111-1111-111111111111'})",
    );
    const content = () => browser.evaluate("document.querySelector('article.canvas')?.innerText");
    await expect.poll(content).toContain("Восстановлено");
    await browser.evaluate("dispatchEvent(new Event('pagehide'))");
    await browser.open(fixture.url("/workspace"));
    await browser.open(url);
    await expect.poll(content).toContain("Восстановлено");
  },
);

workspaceTest(
  "Canvas team preset waits for task input and launches a new task",
  { skip: !chromium, timeout: 45000 },
  async ({ session: { fixture, browser } }) => {
    const { presets } = await import("../../../.projector/presets.json");
    const preset = presets.find((p) => p.workflowId === "project/task-team");
    await browser.open(fixture.url("/workspace"));
    await browser.evaluate(`(async()=>{
      const {preparePresetCanvas}=await import('/packages/client/modules/agent-presets/model/workflow-launch.ts');
      const original=window.fetch;
      window.requests=[];
      window.fetch=async(url,init={})=>{
        if(String(url).includes('/canvases')){
          if(init.method==='POST')window.doc={...JSON.parse(init.body),id:crypto.randomUUID(),revision:1};
          return Response.json(window.doc||[]);
        }
        if(String(url).includes('/workflows/runs')){
          if(init.method==='POST')requests.push(JSON.parse(init.body));
          return Response.json({run:{id:'run1',steps:[],status:'done',output:'Готово'}});
        }
        return original(url,init);
      };
      const canvas=await preparePresetCanvas(${JSON.stringify(preset)},'browser-tab-test');
      await fixture.run('ide.canvas.open',{canvasId:canvas.id});
    })()`);
    const submit = () => browser.click('article.canvas [data-command="ide.canvas.workflow.run"]');
    await submit();
    expect(await browser.evaluate("requests")).toEqual([]);
    await browser.evaluate(
      `{const editor=document.querySelector('article.canvas [data-field-name="task"] .cm-content'); editor.focus(); document.execCommand('insertText',false,'Добавить фильтр')}`,
    );
    await submit();
    await expect
      .poll(() => browser.evaluate("requests[0]"))
      .toMatchObject({
        workflowId: "project/task-team",
        canvas: { blockId: "run", newTask: true },
        input: { task: "Добавить фильтр", route: "Автоматически" },
      });
  },
);
