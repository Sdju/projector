import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

test.concurrent(
  "visual Markdown: synchronous drafts, undo, media and source round trips",
  {
    skip: !chromium,
    timeout: 60000,
    retry: 2,
  },
  async ({ onTestFinished }) => {
    const html = `<!doctype html><div id="editor" style="height: 500px"></div><button id="outside">Outside editor</button><pre id="result">WAITING</pre><script type="module">
    import { createApp, h, nextTick, ref } from 'vue';
    import '/packages/client/app/styles.css';
    import MarkdownViewer from '/packages/client/modules/workspace/modules/viewers/ui/MarkdownViewer.vue';
    import { DockView } from '/packages/client/modules/dock/index.ts';
    import { commandHostKey } from '/packages/client/modules/ui/commands/commands.ts';
    import {createCommandService, defaultKeybindings} from '/packages/core/modules/ide/index.ts';
    const initial = "# Title\\r\\n\\r\\nA **bold** paragraph.\\r\\n\\r\\n![Alt text](../image.png)\\r\\n\\r\\n| A | B |\\r\\n| - | - |\\r\\n| One | Two |\\r\\n\\r\\n~~~js\\r\\nconst value = 1;\\r\\n~~~\\r\\n\\r\\n~~~mermaid\\r\\nflowchart LR\\r\\n  A[Начало] --> B[Готово]\\r\\n~~~\\r\\n\\r\\n\\u003cdetails>\\u003csummary>More\\u003c/summary>Raw HTML\\u003c/details>\\r\\n\\r\\n\\u003cscript>window.unsafeMarkdown = true\\u003c/script>\\r\\n";
    const editable = ref(true); const content = ref(initial); let changes = 0; let failure = ''; let saves = 0; let saved = ''; let sourceRequests = 0; const opened = [];
    const layout = ref({root:{type:'group',id:'g1',panels:['file'],active:'file'},focused:'g1'});
    const app = createApp({ render: () => {
      const draft = content.value;
      return h(DockView, {layout:layout.value,projectId:'test',commandNamespace:'ide.test.tabs',describe:id=>({id,label:'test.md',dirty:draft!==initial}),'onUpdate:layout':value=>layout.value=value}, {
        panel: () => h(MarkdownViewer, { mode: 'document', editable: editable.value, path: 'docs/test.md', projectId: 'test', content: draft, onSave: () => { saves++; saved = content.value; }, onChange: value => { changes++; content.value = value; }, onOpen: path => opened.push(path), onMode: mode => { if (mode === 'source') sourceRequests++ }, onError: message => failure = message })
      });
    } });
    const sdk = createCommandService(defaultKeybindings);
    app.provide(commandHostKey, {revision:ref(0),createScope:(id,context)=>sdk.createScope(id,context),reportError:error=>{failure=String(error);}});
    app.mount('#editor');
    const scope = sdk.createScope('editor', () => ({surface:'editor'}));
    scope.registerCommand({id:'ide.editor.file.save',title:'Save',run:() => {saves++; saved=content.value;}});
    document.getElementById('editor').addEventListener('keydown', event => {
      const binding=scope.resolveKeybinding(event,true);
      if(binding){event.preventDefault();event.stopPropagation();void scope.executeCommand(binding.command,binding.args);}
    },true);
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const wait = async (predicate) => { for (let n = 0; n < 200; n++) { if (failure) throw new Error(failure); if (predicate()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('Editor did not become ready'); };
    try {
      await wait(() => document.querySelector('[aria-label="Редактор документа Markdown"]'));
      check(changes === 0, 'Opening the document must not create a draft');
      const editor = document.querySelector('.milkdown .ProseMirror');
      async function checkImagePreview() {
        const image = editor.querySelector('img.image-inline');
        await wait(() => image?.naturalWidth);
        const before = changes;
        image.click();
        await wait(() => document.querySelector('dialog[open] .image-viewport'));
        const dialog = document.querySelector('dialog[open]');
        const preview = dialog.querySelector('img');
        check(preview?.src === image.currentSrc && preview.alt === image.alt, 'Image preview must use the resolved source and original alt text');
        check(dialog.querySelector('[aria-label="Вписать"]'), 'Image preview must have the shared viewer controls');
        dialog.querySelector('[aria-label="Закрыть"]').click();
        await wait(() => !document.querySelector('dialog[open]'));
        check(changes === before, 'Opening and closing an image must not change the document');
      }
      await checkImagePreview();
      check(!document.querySelector('.markdown-toolbar'), 'There must be no upper toolbar');
      check(editor.contentEditable === 'true', 'The formatted document must be editable');
      check(editor.querySelector('strong').textContent === 'bold', 'Bold must render visually');
      await wait(() => editor.querySelector('.mermaid-diagram svg.pele'));
      const diagram = editor.querySelector('.mermaid-diagram');
      check(getComputedStyle(diagram).getPropertyValue('--pele-fg').trim() === getComputedStyle(document.documentElement).getPropertyValue('--text').trim(), 'Mermaid must inherit the application theme');
      editor.querySelector('.mermaid-diagram .mermaid-canvas svg').dispatchEvent(new MouseEvent('click', {bubbles:true}));
      await wait(() => document.querySelector('dialog[open] .image-viewport .image-svg svg.pele'));
      const inlineFill = getComputedStyle(diagram.querySelector('.pele-node rect')).fill;
      const modalFill = getComputedStyle(document.querySelector('dialog[open] .pele-node rect')).fill;
      check(modalFill === inlineFill, 'Mermaid modal must keep the inline diagram theme');
      check(document.querySelector('dialog[open] .view-controls select'), 'Mermaid viewer must have the standard background control');
      check(document.querySelector('dialog[open] [aria-label="Вписать"]'), 'Mermaid viewer must have the standard fit control');
      document.querySelector('dialog[open] [aria-label="Закрыть"]').click();
      await wait(() => !document.querySelector('dialog[open]'));
      editor.querySelector('.mermaid-diagram [aria-label="Редактировать исходный код"]').click();
      check(sourceRequests === 1, 'The Mermaid source button must open Markdown source mode');
      saves = 0;
      content.value = ${JSON.stringify("| Область | Реализация | Ограничение |\n| --- | --- | --- |\n| GitHub | `server/modules/integrations/github.ts`: PAT и OAuth Device Flow | Проверка пользователя |\n| Workspace | `$XDG_DATA_HOME/projector/workspaces/<workspaceId>/repo` | Рабочие файлы на диске хоста |\n")};
      await nextTick();
      const host = document.getElementById('editor');
      for (const width of [820, 360]) {
        host.style.width = width + 'px';
        const table = editor.querySelector('.milkdown-table-block table.children');
        // A wide table grows past the text column and scrolls inside its own wrapper, not the block.
        const wrapper = table.closest('.table-wrapper');
        check(wrapper && getComputedStyle(wrapper).overflowX === 'auto', 'The table must scroll in its wrapper at width ' + width);        for (const cell of table.querySelectorAll('td,th'))
          check(cell.scrollWidth <= cell.clientWidth + 1, 'Long inline code must fit its table cell at width ' + width);
      }
      host.style.removeProperty('width');
      // Reproduce the paint-order failure with an opaque, positioned quote.
      content.value = '> Quote text\\n\\n> > Nested quote\\n'; await nextTick();
      const quoteSelection = window.getSelection();
      for (const quote of editor.querySelectorAll('blockquote')) {
        const paragraph = quote.querySelector('p');
        const quoteRange = document.createRange();
        quoteRange.setStart(paragraph.firstChild, 3); quoteRange.collapse(true);
        editor.focus();
        quoteSelection.removeAllRanges(); quoteSelection.addRange(quoteRange);
        await wait(() => {
          const caret = editor.querySelector('.prosemirror-virtual-cursor');
          if (!caret) return false;
          const cursorRect = caret.getBoundingClientRect();
          const textRect = quoteRange.getBoundingClientRect();
          return Math.abs(cursorRect.x - textRect.x) < 3 && Math.abs(cursorRect.y - textRect.y) < 3;
        });
        const caret = editor.querySelector('.prosemirror-virtual-cursor');
        // Hit-test the actual paint order, temporarily enabling pointer events.
        caret.style.pointerEvents = 'auto';
        try {
          const rect = caret.getBoundingClientRect();
          check(document.elementFromPoint(rect.x + 1, rect.y + 5) === caret, 'The caret must paint above quote backgrounds, including nested quotes');
        } finally { caret.style.removeProperty('pointer-events'); }
      }
      content.value = initial; await nextTick();
      changes = 0;
      const image = editor.querySelector('img:not(.ProseMirror-separator)');
      check(image && image.getAttribute('src').includes('workspace/asset?path=image.png'), 'Local image must render through the project asset endpoint');
      check(!window.unsafeMarkdown && !editor.querySelector('script'), 'Embedded scripts must not execute');
      const heading = editor.querySelector('h1');
      const range = document.createRange(); range.selectNodeContents(heading); range.collapse(false);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); editor.focus();
      document.execCommand('insertText', false, ' edited');
      await Promise.resolve(); await nextTick();
      check(editor.isConnected && document.querySelector('.milkdown .ProseMirror') === editor, 'Updating a draft through the desktop dock must keep the same editor');
      check(document.activeElement === editor && editor.contains(window.getSelection().anchorNode), 'Typing must preserve editor focus and selection');
      check(content.value.startsWith('# Title edited'), 'The draft must update in the same transaction, before Ctrl+S or unmount');
      editor.dispatchEvent(new KeyboardEvent('keydown', {key:'s', code:'KeyS', ctrlKey:true, bubbles:true, cancelable:true}));
      check(saved === content.value && saves === 1, 'Ctrl+S must save the latest visual edit');
      sdk.setKeybindings([{key:'Mod+Shift+S',command:'ide.editor.file.save',allowInput:true}]);
      editor.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true}));
      check(saves===1,'The old Ctrl+S binding must stop saving after a remap');
      editor.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));
      check(saves===2 && saved===content.value,'The remapped shortcut must save the current draft');
      document.getElementById('outside').focus();
      check(saved === content.value && saves === 3, 'Losing focus must save without a button');
      editor.focus();
      check(content.value.includes('![Alt text](../image.png)'), 'Image path and alt text must survive an edit elsewhere');
      check(content.value.includes('<details><summary>More</summary>Raw HTML</details>'), 'Raw HTML must survive edits');
      check(content.value.includes('const value = 1;') && content.value.includes('One') && content.value.includes('Two'), 'Code and table content must survive edits');
      check(!content.value.split(String.fromCharCode(13, 10)).join('').includes(String.fromCharCode(10)), 'CRLF must survive edits');
      editor.dispatchEvent(new KeyboardEvent('keydown', {key:'z', code:'KeyZ', ctrlKey:true, bubbles:true,cancelable:true}));
      await Promise.resolve(); await nextTick();
      check(content.value === initial, 'Undo must restore the original Markdown byte for byte');
      const links = '# Links\\n\\n[**Local**](../README.md) [Nested](guide/start.md) [Encoded](./hello%20world.md) [Web](https://example.com/docs) [HTTP](http://example.com) [Protocol relative](//example.com/docs)\\n\\n<div><a href="../package.json"><strong>HTML link</strong></a></div>\\n';
      content.value = links; await nextTick();
      const linkChanges = changes;
      const local = editor.querySelector('a[href="../README.md"]');
      check(local, 'Relative Markdown links must render');
      local.dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true}));
      check(opened.length === 0, 'Ordinary click must keep document links editable');
      // An editor/node-view listener must not swallow navigation before our handler runs.
      local.addEventListener('click', event => event.stopPropagation());
      local.dispatchEvent(new MouseEvent('mousedown', {bubbles:true,cancelable:true,ctrlKey:true,button:0}));
      local.dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,ctrlKey:true,button:0}));
      check(opened.join() === 'README.md', 'Ctrl+click on link text must open the project file once');
      editor.querySelector('a[href="guide/start.md"]').dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,ctrlKey:true}));
      editor.querySelector('a[href="./hello%20world.md"]').dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,metaKey:true}));
      editor.querySelector('.markdown-html a strong').dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,ctrlKey:true}));
      check(opened.join('|') === 'README.md|docs/guide/start.md|docs/hello world.md|package.json', 'Relative, encoded and HTML paths must resolve against the current document');
      {
        for (const href of ['https://example.com/docs', 'http://example.com', '//example.com/docs']) {
          const link = editor.querySelector('a[href="'+href+'"]');
          const click = new MouseEvent('click', {bubbles:true,cancelable:true,ctrlKey:true});
          link.dispatchEvent(click);
          check(link.target === '_blank' && link.rel === 'noopener noreferrer' && !click.defaultPrevented, 'HTTP(S) Ctrl+click must use the browser native new-tab link action');
        }
        const preview = document.querySelector('.milkdown-link-preview');
        check(preview, 'The editor link preview must exist');
        // Its anchor is outside the editable document and should follow a plain click.
        const previewLink = document.createElement('a'); previewLink.href = '../preview.md'; preview.append(previewLink);
        previewLink.dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true}));
        check(opened.at(-1) === 'preview.md', 'A relative link in the floating preview must open inside the project');
        previewLink.href = 'https://example.com/preview';
        const previewClick = new MouseEvent('click', {bubbles:true,cancelable:true});
        previewLink.dispatchEvent(previewClick);
        check(previewLink.target === '_blank' && previewLink.rel === 'noopener noreferrer' && !previewClick.defaultPrevented, 'An HTTP preview link must use the browser native new-tab link action');
        previewLink.remove();
      }
      check(changes === linkChanges && content.value === links, 'Following links must not edit the Markdown');
      content.value = '[![Linked image](../image.png)](../README.md)'; await nextTick();
      const linkedImage = editor.querySelector('a img.image-inline');
      await wait(() => linkedImage?.naturalWidth);
      linkedImage.dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,ctrlKey:true}));
      check(opened.at(-1) === 'README.md' && !document.querySelector('dialog[open]'), 'An image inside a link must follow the link');
      content.value = '# From source\\n\\nNew **text**.\\n'; await nextTick();
      check(editor.querySelector('h1').textContent === 'From source', 'Source changes must update the visual document');
      check(editor.querySelector('strong').textContent === 'text', 'Source formatting must render');
      content.value = '# Long document\\n\\n' + 'Paragraph.\\n\\n'.repeat(80) + 'Last paragraph.\\n';
      await nextTick();
      const lastParagraph = editor.querySelector('p:last-of-type');
      const endRange = document.createRange(); endRange.selectNodeContents(lastParagraph); endRange.collapse(false);
      selection.removeAllRanges(); selection.addRange(endRange); editor.focus();
      lastParagraph.scrollIntoView({block:'end'});
      const scroller = document.querySelector('.visual-markdown');
      const scrollTop = scroller.scrollTop;
      check(scrollTop > 0, 'The long-document regression must start below the top');
      for (const text of [' first', ' second']) {
        document.execCommand('insertText', false, text);
        await Promise.resolve(); await nextTick();
        check(editor.isConnected && document.activeElement === editor, 'Repeated edits must preserve the mounted editor and focus');
        check(lastParagraph.contains(selection.anchorNode) && selection.isCollapsed, 'Repeated edits must keep the caret in the edited paragraph');
        check(Math.abs(scroller.scrollTop - scrollTop) < 2, 'Repeated edits must preserve the document scroll position');
      }
      check(content.value.includes('Last paragraph. first second'), 'Successive edits must append at the current caret');
      editable.value = false;
      await nextTick(); await new Promise(resolve => setTimeout(resolve, 50));
      check(editor.contentEditable === 'false', 'Readonly mode must disable the same visual editor');
      check(!editor.querySelector('[contenteditable=true]'), 'Nested code blocks must also be readonly');
      content.value = initial;
      await nextTick();
      await checkImagePreview();
      const readonlyContent = content.value; const readonlyChanges = changes;
      editor.focus(); document.execCommand('insertText', false, ' forbidden');
      await nextTick();
      check(content.value === readonlyContent && changes === readonlyChanges, 'Readonly mode must never publish a draft');
      app.unmount();
      document.getElementById('result').textContent = 'PASS';
    } catch (error) { document.getElementById('result').textContent = 'FAIL: ' + error.stack; }
  </script>`;
    const fixture = await createBrowserFixture({
      pages: { "/__markdown_test": html },
      responses: [
        {
          startsWith: "/api/projects/",
          type: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" /></svg>',
        },
        { equals: "/favicon.ico", status: 204 },
      ],
    });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    expect(await browser.result(fixture.url("/__markdown_test"))).toBe("PASS");
  },
);
