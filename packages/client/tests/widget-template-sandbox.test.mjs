import "../../../tests/helpers/builtins.mjs";
import { createSSRApp, defineComponent, h, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { expect, test } from "vite-plus/test";
import {
  compileScript,
  compileTemplate,
  createWidgetHost,
  loadCompiler,
} from "../modules/widget-runtime/index.ts";

const Card = defineComponent({
  name: "Card",
  setup(_, { slots }) {
    return () => h("div", slots.default?.());
  },
});

test("untrusted templates reject disallowed tags, attributes, directives, and URL schemes", async () => {
  await loadCompiler();
  const blocked = [
    '<Card><iframe src="https://example.com" /></Card>',
    "<Card><IFRAME /></Card>",
    "<Card><script>alert(1)</script></Card>",
    "<Card><style>body{display:none}</style></Card>",
    '<Card><object data="x" /></Card>',
    '<Card><embed src="x" /></Card>',
    '<Card><base href="https://evil.test/" /></Card>',
    '<Card><meta http-equiv="refresh" content="0" /></Card>',
    '<Card><link rel="stylesheet" href="https://evil.test/x.css" /></Card>',
    "<Card><svg><foreignObject><div>x</div></foreignObject></svg></Card>",
    '<Card><component :is="tag" /></Card>',
    '<Card><Teleport to="body"><div>x</div></Teleport></Card>',
    '<Card><div v-html="raw" /></Card>',
    '<Card onclick="alert(1)" />',
    '<Card><button onclick="alert(1)">x</button></Card>',
    '<Card><img src="x" onerror="fetch(\'/api\')" /></Card>',
    '<Card><div :onclick="fn" /></Card>',
    '<Card><div :innerHTML="raw" /></Card>',
    '<Card><form action="https://evil.test"><button>Go</button></form></Card>',
    '<Card><button formaction="https://evil.test">Go</button></Card>',
    '<Card><div :is="tag" /></Card>',
    '<Card><a href="javascript:alert(1)">click</a></Card>',
    '<Card><a href="  JaVaScRiPt:alert(1)">click</a></Card>',
    '<Card><a href="java\tscript:alert(1)">click</a></Card>',
    '<Card><a href="vbscript:msgbox(1)">click</a></Card>',
    '<Card><img src="data:text/html,<script>alert(1)</script>" /></Card>',
    '<Card><img src="data:image/svg+xml,<svg onload=alert(1)>" /></Card>',
  ];
  for (const template of blocked) {
    expect(() => compileTemplate(template), template).toThrow(/Disallowed/);
  }
});

test("untrusted templates reject constructor/prototype escapes and dangerous globals in expressions", async () => {
  await loadCompiler();
  const blocked = [
    "<Card>{{ ({}).constructor.constructor('return 1')() }}</Card>",
    "<Card>{{ a.__proto__ }}</Card>",
    "<Card>{{ a.prototype }}</Card>",
    "<Card>{{ obj['constructor'] }}</Card>",
    '<Card>{{ obj["__proto__"] }}</Card>',
    "<Card>{{ obj[`constructor`] }}</Card>",
    "<Card>{{ obj['\\x63onstructor'] }}</Card>",
    "<Card>{{ window.location }}</Card>",
    "<Card>{{ document.cookie }}</Card>",
    "<Card>{{ globalThis }}</Card>",
    "<Card>{{ fetch('/api/status') }}</Card>",
    "<Card>{{ eval('1+1') }}</Card>",
    "<Card>{{ Function('return 1')() }}</Card>",
    "<Card>{{ import('/x.js') }}</Card>",
    "<Card>{{ wind\\u006fw }}</Card>",
    "<Card>{{ ({}).constr\\u0075ctor }}</Card>",
    "<Card>{{ `out: ${fetch('/api')}` }}</Card>",
    "<Card><button @click=\"fetch('/api')\">Go</button></Card>",
    '<Card :title="document.title" />',
    '<Card v-if="window" />',
    '<Card><div v-for="x in window.frames">{{ x }}</div></Card>',
    '<Card :[window]="1" />',
    "<Card>{{ $root }}</Card>",
    "<Card>{{ _ctx }}</Card>",
  ];
  for (const template of blocked) {
    expect(() => compileTemplate(template), template).toThrow(/Disallowed/);
  }
});

test("untrusted templates allow normal widget expressions, strings, and local names", async () => {
  await loadCompiler();
  const allowed = [
    `<Card :online="true">{{ row.document }} {{ row?.window }}</Card>`,
    `<Card title="window size and document title">{{ Math.round(total / count) }}</Card>`,
    `<Card>{{ Object.keys(items).length }} / {{ items.filter(i => i.status === 'open').length }}</Card>`,
    `<Card><button @click="open = !open">{{ open ? 'Close' : 'Open' }}</button></Card>`,
    `<Card><input :value="val" @input="val = $event.target.value" /></Card>`,
    `<Card><div v-for="(item, i) in list" :key="i">{{ item.parent }}: {{ item.location }}</div></Card>`,
    `<Card>{{ \`Result: \${count * 2} (\${label})\` }}</Card>`,
    `<Card><a href="https://example.com">docs</a></Card>`,
  ];
  for (const template of allowed) {
    expect(() => compileTemplate(template), template).not.toThrow();
  }
});

test("host render proxy blocks fallthrough to globalThis and exposes only safe globals", async () => {
  await loadCompiler();
  const sentinel = "__projectorSandboxTestGlobal";
  globalThis[sentinel] = "LEAKED";
  try {
    // Strict mode: accessing an undeclared global throws ReferenceError instead of reading globalThis.
    const StrictHost = createWidgetHost({
      components: { Card },
      render: shallowRef(compileTemplate(`<Card>{{ ${sentinel} }}</Card>`)),
      script: shallowRef(undefined),
      strict: ref(true),
      fail: () => {},
    });
    await expect(renderToString(createSSRApp(StrictHost))).rejects.toThrow(ReferenceError);

    // Loose streaming mode: undeclared global reads as undefined, never leaks globalThis.
    const LooseHost = createWidgetHost({
      components: { Card },
      render: shallowRef(compileTemplate(`<Card>{{ ${sentinel} ?? 'SAFE' }}</Card>`)),
      script: shallowRef(undefined),
      strict: ref(false),
      fail: () => {},
    });
    expect(await renderToString(createSSRApp(LooseHost))).toContain("SAFE");

    // Keep normal Object helpers available to Canvas and chat templates.
    const SafeHost = createWidgetHost({
      components: { Card },
      render: shallowRef(
        compileTemplate(
          `<Card>{{ Math.round(n) }}|{{ Object.keys(obj).join(',') }}|{{ Object.getOwnPropertyNames(obj).length }}</Card>`,
        ),
      ),
      script: shallowRef(compileScript("return { n: 2.6, obj: { a: 1, b: 2 } };")),
      strict: ref(true),
      fail: () => {},
    });
    expect(await renderToString(createSSRApp(SafeHost))).toContain("3|a,b|2");
  } finally {
    delete globalThis[sentinel];
  }
});

test("runtime vnode guard blocks dynamically constructed javascript: URLs and innerHTML", async () => {
  await loadCompiler();

  const UrlHost = createWidgetHost({
    components: { Card },
    render: shallowRef(compileTemplate(`<Card><a :href="scheme + 'alert(1)'">x</a></Card>`)),
    script: shallowRef(compileScript("return { scheme: 'javascript:' };")),
    strict: ref(true),
    fail: () => {},
  });
  await expect(renderToString(createSSRApp(UrlHost))).rejects.toThrow(/Disallowed URL/);

  const HtmlHost = createWidgetHost({
    components: { Card },
    render: shallowRef(compileTemplate(`<Card><div v-bind="evil" /></Card>`)),
    script: shallowRef(compileScript("return { evil: { innerHTML: '<b>pwn</b>' } };")),
    strict: ref(true),
    fail: () => {},
  });
  await expect(renderToString(createSSRApp(HtmlHost))).rejects.toThrow(/Disallowed attribute/);
});

test("trusted project widget templates keep their separate cache and bypass untrusted restrictions", async () => {
  await loadCompiler();
  const tpl = '<div v-html="raw" />';
  expect(() => compileTemplate(tpl)).toThrow(/Disallowed directive/);
  expect(() => compileTemplate(tpl, { trusted: true })).not.toThrow();
  // Untrusted cache entry was not polluted by the trusted compile.
  expect(() => compileTemplate(tpl)).toThrow(/Disallowed directive/);
});
