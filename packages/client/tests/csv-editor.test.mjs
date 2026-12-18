import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

test.concurrent(
  "CSV table edits cells and toggles the source editor",
  { skip: !chromium, timeout: 60000, retry: 2 },
  async ({ onTestFinished }) => {
    const html = `<!doctype html><div id="editor" style="height:500px"></div><button id="outside">Outside</button><pre id="result">WAITING</pre><script type="module">
      import { createApp, h, nextTick, ref } from 'vue';
      import '/packages/client/app/styles.css';
      import CsvViewer from '/packages/client/modules/workspace/modules/viewers/ui/CsvViewer.vue';
      import { provideEditorTopbar } from '/packages/client/modules/workspace/modules/viewers/lib/editor-topbar.ts';
      import { commandHostKey } from '/packages/client/modules/ui/commands/commands.ts';
      import { createCommandService, defaultKeybindings } from '/packages/core/modules/ide/index.ts';
      const initial = 'name,note\\r\\nAlice,"hello, world"\\r\\n';
      const content = ref(initial); const mode = ref('table'); const editable = ref(true); let saved = ''; let commands = 0; let commandError = '';
      const sdk = createCommandService(defaultKeybindings);
      const app = createApp({
        setup:()=>({topbar:provideEditorTopbar()}),
        render: () => h('section',{style:'height:500px;display:flex'},[h('div',{ref:'topbar'}),h(CsvViewer, {
          path:'data.csv', projectId:'test', content:content.value, mode:mode.value, editable:editable.value,
          onChange:value => content.value=value,
          onSave:() => saved=content.value,
          onCommand:id => { if(id==='ide.editor.csv.toggleSource'){commands++;mode.value=mode.value==='table'?'source':'table';} }
        })])
      });
      app.provide(commandHostKey, { revision: ref(0), createScope: (id, context) => sdk.createScope(id, context), reportError: error => { commandError = String(error); } });
      app.mount('#editor');
      const check=(value,message)=>{if(!value)throw new Error(message);};
      const wait=async predicate=>{for(let n=0;n<200;n++){if(predicate())return;await new Promise(r=>setTimeout(r,20));}throw new Error('CSV editor did not become ready');};
      try {
        await wait(()=>document.querySelector('[aria-label="Строка 2, столбец 2"]'));
        check(document.querySelectorAll('tbody tr').length===2,'CSV rows must render');
        const registeredIds = sdk.getCommands().map(command => command.id);
        check(registeredIds.includes('ide.editor.csv.addRow') && registeredIds.includes('ide.editor.csv.addColumn'), 'CSV row/column actions must be registered as IDE commands');
        const cell=document.querySelector('[aria-label="Строка 2, столбец 2"]');
        cell.value='a, "quote"';cell.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
        check(content.value==='name,note\\r\\nAlice,"a, ""quote"""\\r\\n','Cell edits must serialize CSV and preserve CRLF');
        await wait(()=>[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Строка'));
        [...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Строка').click();await nextTick();
        await wait(()=>saved===content.value);
        [...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Столбец').click();await nextTick();
        await wait(()=>saved===content.value);
        check(!commandError,'CSV commands must not report errors: '+commandError);
        check(document.querySelectorAll('tbody tr').length===3,'Add row must work');
        check(document.querySelector('[aria-label="Строка 3, столбец 3"]'),'Add column must extend every row');
        const editCell=document.querySelector('[aria-label="Строка 2, столбец 2"]');
        editCell.focus();
        editCell.value='updated';editCell.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
        document.getElementById('outside').focus();
        await wait(()=>saved===content.value);
        check(saved===content.value,'Focus loss must save the latest table draft');
        // Single-column addRow must preserve the appended empty row.
        content.value='a\\n1';await nextTick();
        await wait(()=>document.querySelectorAll('tbody tr').length===2);
        [...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Строка').click();await nextTick();
        await wait(()=>document.querySelectorAll('tbody tr').length===3);
        // Jagged rows: editing beyond row length and adding a column must not create holes.
        content.value='a,b,c\\n1';await nextTick();
        await wait(()=>document.querySelector('[aria-label="Строка 2, столбец 3"]'));
        const jaggedCell=document.querySelector('[aria-label="Строка 2, столбец 3"]');
        jaggedCell.value='z';jaggedCell.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
        check(content.value==='a,b,c\\n1,,z','Editing beyond jagged row length must pad empty cells');
        [...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Столбец').click();await nextTick();
        await wait(()=>content.value==='a,b,c,\\n1,,z,');
        // Malformed CSV must show parse error and let user switch to source.
        content.value='a,"broken';await nextTick();
        await wait(()=>document.querySelector('.csv-error')?.textContent.includes('Не закрыта кавычка'));
        document.querySelector('.csv-error button').click();
        await wait(()=>document.querySelector('.cm-editor'));
        check(commands===1 && mode.value==='source','Error button must open source mode');
        content.value=initial;await nextTick();
        document.querySelector('[aria-label="Показать как таблицу"]').click();
        await wait(()=>document.querySelector('[aria-label="Строка 2, столбец 2"]'));
        editable.value=false;await nextTick();
        check([...document.querySelectorAll('textarea')].every(input=>input.readOnly),'Readonly CSV must disable all cells');
        check(![...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Строка'),'Readonly CSV must hide editing controls');
        editable.value=true;content.value=Array.from({length:1000},(_,index)=>'row-'+index+',value-'+index).join('\\n');await nextTick();
        await wait(()=>document.querySelectorAll('tbody tr[data-index]').length>0);
        check(document.querySelectorAll('tbody tr[data-index]').length<100,'Large CSV must mount only visible rows');
        const scroller=document.querySelector('.csv-table-scroll');scroller.scrollTop=scroller.scrollHeight;scroller.dispatchEvent(new Event('scroll'));
        await wait(()=>document.querySelector('[aria-label="Строка 1000, столбец 1"]'));
        check(document.querySelector('[aria-label="Строка 1000, столбец 1"]').value==='row-999','Virtual scroll must reach the last CSV row');
        app.unmount();document.getElementById('result').textContent='PASS';
      } catch(error) {document.getElementById('result').textContent='FAIL: '+error.stack;}
    </script>`;
    const fixture = await createBrowserFixture({ pages: { "/__csv_test": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    expect(await browser.result(fixture.url("/__csv_test"))).toBe("PASS");
  },
);
