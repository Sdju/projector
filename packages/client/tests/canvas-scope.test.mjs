import { computed, createSSRApp, nextTick, ref, shallowRef, watch } from "vue";
import { renderToString } from "vue/server-renderer";
import { expect, test, vi } from "vite-plus/test";
import {
  compileScript,
  compileTemplate,
  createWidgetHost,
  loadCompiler,
} from "../modules/widget-runtime/index.ts";
import { CANVAS_SCRIPT_ARGS, createCanvasScope } from "../modules/canvas/scope.ts";

test("usePersist keeps the original revision when rollback arrives before flush", async () => {
  const doc = shallowRef(makeDoc({ revision: 2, data: { count: 2 } }));
  const patchData = vi.fn(async () => {
    throw new Error("Canvas изменился");
  });
  const scope = createCanvasScope({ doc, projectId: () => "p1", patchData });
  try {
    const count = scope.usePersist("count", 0);
    count.value = 3;
    doc.value = makeDoc({ revision: 3, data: { count: 1 } });
    await scope.flush();
    expect(patchData.mock.calls[0][2]).toEqual({ baseRevision: 2, set: { count: 3 } });
    expect(count.value).toBe(1);
  } finally {
    scope.stop();
  }
});

function makeDoc(overrides = {}) {
  return {
    id: "canvas-1",
    title: "Калькулятор",
    revision: 1,
    blocks: [],
    ...overrides,
  };
}

test("usePersist reads existing data, uses default/getter without writing on mount, and shares one ref per key", () => {
  const patchData = vi.fn(async () => makeDoc({ revision: 2 }));
  const doc = shallowRef(makeDoc({ data: { rate: 15 } }));
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    const rateA = scope.usePersist("rate", 10);
    const rateB = scope.usePersist("rate", 99);
    expect(rateA).toBe(rateB);
    expect(rateA.value).toBe(15);

    const getter = vi.fn(() => ({ x: 1, y: 2 }));
    const point = scope.usePersist("point", getter);
    expect(point.value).toEqual({ x: 1, y: 2 });
    expect(getter).toHaveBeenCalledTimes(1);
    expect(patchData).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});

test("usePersist persists deep local mutations and reacts to external updates without echo writes", async () => {
  const patches = [];
  const doc = shallowRef(makeDoc({ data: { count: 2, params: { zoom: 1 } } }));
  const patchData = vi.fn(async (_project, _id, body) => {
    patches.push(body);
    const nextData = { ...doc.value.data };
    for (const key of body.remove ?? []) delete nextData[key];
    Object.assign(nextData, body.set ?? {});
    const updated = makeDoc({ revision: doc.value.revision + 1, data: nextData });
    doc.value = updated;
    return updated;
  });

  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    const count = scope.usePersist("count", 0);
    const params = scope.usePersist("params", () => ({ zoom: 1 }));
    const doubled = computed(() => count.value * 2);
    const seen = [];
    watch(count, (value) => seen.push(value), { flush: "sync" });

    expect(doubled.value).toBe(4);

    // Deep local mutation triggers debounced PATCH
    params.value.zoom = 2.5;
    await scope.flush();
    expect(patches).toEqual([{ baseRevision: 1, set: { params: { zoom: 2.5 } } }]);

    // External update (e.g. workflow ctx.canvas.patch) updates ref and triggers reactive effects,
    // without echoing a PATCH back to the server.
    patches.length = 0;
    doc.value = makeDoc({
      revision: doc.value.revision + 1,
      data: { count: 10, params: { zoom: 2.5 } },
    });
    await nextTick();
    expect(count.value).toBe(10);
    expect(doubled.value).toBe(20);
    expect(seen).toEqual([10]);
    await scope.flush();
    expect(patches).toEqual([]);

    // External removal resets ref back to default and triggers reactivity
    doc.value = makeDoc({
      revision: doc.value.revision + 1,
      data: { params: { zoom: 2.5 } },
    });
    await nextTick();
    expect(count.value).toBe(0);
    expect(doubled.value).toBe(0);
    expect(seen).toEqual([10, 0]);
    await scope.flush();
    expect(patches).toEqual([]);
  } finally {
    scope.stop();
  }
});

test("document script uses usePersist and does not restart when only data changes", async () => {
  const patchData = vi.fn(async () => makeDoc({ revision: 2 }));
  const doc = shallowRef(
    makeDoc({
      data: { a: 3 },
      script: `
        const a = usePersist("a", 1);
        const runs = ref(1);
        const squared = computed(() => a.value * a.value);
        return { a, runs, squared };
      `,
    }),
  );
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    expect(scope.shared.a).toBe(3);
    expect(scope.shared.squared).toBe(9);
    const initialVersion = scope.version.value;

    // External data update updates computed without re-running doc.script
    scope.shared.runs = 99;
    doc.value = makeDoc({
      revision: 2,
      script: doc.value.script,
      data: { a: 5 },
    });
    await nextTick();
    expect(scope.version.value).toBe(initialVersion);
    expect(scope.shared.runs).toBe(99);
    expect(scope.shared.a).toBe(5);
    expect(scope.shared.squared).toBe(25);
  } finally {
    scope.stop();
  }
});

test("usePersist rejects prototype keys and does not write when archived", async () => {
  const patchData = vi.fn(async () => makeDoc({ revision: 2 }));
  const doc = shallowRef(makeDoc({ archived: true, data: { x: 1 } }));
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    expect(() => scope.usePersist("constructor", 1)).toThrow();
    expect(() => scope.usePersist("__proto__", 1)).toThrow();
    const x = scope.usePersist("x", 0);
    x.value = 2;
    await scope.flush();
    expect(patchData).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});

test("view block host resolves shared document names and its own script with usePersist", async () => {
  await loadCompiler();
  const patchData = vi.fn(async () => makeDoc({ revision: 2 }));
  const doc = shallowRef(
    makeDoc({
      data: { progress: 55 },
      script: `
        const progress = usePersist("progress", 0);
        const scale = usePersist("scale", 1);
        return { progress, scale };
      `,
    }),
  );
  const canvasScope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    const fail = vi.fn();
    const Host = createWidgetHost({
      components: {},
      render: shallowRef(
        compileTemplate(`<p>{{ scale }}|{{ bonus }}|{{ effective }}|{{ canvas.title }}</p>`),
      ),
      script: shallowRef(
        compileScript(
          `const p = usePersist("progress", 0);
           const s = usePersist("scale", 1);
           const bonus = ref(10);
           const effective = computed(() => p.value * s.value + bonus.value);
           return { bonus, effective, canvas };`,
          CANVAS_SCRIPT_ARGS,
        ),
      ),
      strict: ref(true),
      fail,
      shared: canvasScope.shared,
      args: () => [canvasScope.usePersist, canvasScope.canvasApi],
    });
    const html = await renderToString(createSSRApp(Host));
    expect(fail).not.toHaveBeenCalled();
    expect(html).toContain("1|10|65|Калькулятор");
  } finally {
    canvasScope.stop();
  }
});

test("document script cannot export names that would shadow script parameters", () => {
  const doc = shallowRef(
    makeDoc({ script: `return { canvas: 1, ref: 2, usePersist: 3, total: 4 };` }),
  );
  const scope = createCanvasScope({ doc, projectId: () => "p1", patchData: vi.fn() });
  try {
    expect(scope.shared).toEqual({ total: 4 });
    expect(scope.scriptError.value).toContain("canvas");
    expect(scope.scriptError.value).toContain("usePersist");
  } finally {
    scope.stop();
  }
});

test("a failed data write returns the value to the saved one and reports the error", async () => {
  const patchData = vi.fn(async () => {
    throw new Error("сеть недоступна");
  });
  const doc = shallowRef(makeDoc({ data: { rate: 15 } }));
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    const rate = scope.usePersist("rate", 0);
    rate.value = 20;
    await scope.flush();
    expect(patchData).toHaveBeenCalledTimes(1);
    expect(rate.value).toBe(15);
    expect(scope.saveError.value).toContain("сеть недоступна");
  } finally {
    scope.stop();
  }
});

test("an archived document shows the saved value again instead of dropping the change silently", async () => {
  const patchData = vi.fn();
  const doc = shallowRef(makeDoc({ archived: true, data: { rate: 15 } }));
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 10, patchData });
  try {
    const rate = scope.usePersist("rate", 0);
    rate.value = 20;
    await Promise.resolve();
    expect(rate.value).toBe(15);
    await scope.flush();
    expect(patchData).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});

test("changes made before the document loads are kept and saved once it arrives", async () => {
  const patchData = vi.fn(async () => makeDoc({ revision: 2, data: { rate: 20 } }));
  const doc = shallowRef(undefined);
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 5, patchData });
  try {
    const rate = scope.usePersist("rate", 10);
    rate.value = 20;
    await scope.flush();
    expect(patchData).not.toHaveBeenCalled();
    doc.value = makeDoc({ data: { rate: 15 } });
    expect(rate.value).toBe(20);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patchData).toHaveBeenCalledWith(
      "p1",
      "canvas-1",
      { baseRevision: 1, set: { rate: 20 } },
      undefined,
    );
  } finally {
    scope.stop();
  }
});

test("switching documents stops the watchers of the previous document's keys", async () => {
  const patchData = vi.fn(async () => makeDoc({ revision: 2 }));
  const doc = shallowRef(makeDoc({ data: { rate: 15 } }));
  const scope = createCanvasScope({ doc, projectId: () => "p1", debounceMs: 5, patchData });
  try {
    const old = scope.usePersist("rate", 0);
    doc.value = makeDoc({ id: "canvas-2", data: { rate: 1 } });
    old.value = 99;
    await scope.flush();
    expect(patchData).not.toHaveBeenCalled();
    const fresh = scope.usePersist("rate", 0);
    expect(fresh).not.toBe(old);
    expect(fresh.value).toBe(1);
  } finally {
    scope.stop();
  }
});
