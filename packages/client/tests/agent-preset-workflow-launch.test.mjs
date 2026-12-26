import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  buildPresetWorkflowInput,
  presetBindsCanvas,
} from "@ai-projector/core/modules/agent-preset/index.ts";
import { canvasFieldsFromPresetForm } from "../modules/agent-presets/model/canvas-form.ts";
import {
  executeWorkflowPreset,
  chatPresetsOf,
  matchingCanvasWorkflowBlock,
  preparePresetCanvas,
  workflowPresetsOf,
} from "../modules/agent-presets/model/workflow-launch.ts";

const agent = {
  id: "preset-a",
  title: "Ревью",
  prompt: "Проверь diff.",
  source: "global",
};
const workflow = {
  id: "preset-w",
  title: "Сборка",
  prompt: "fast",
  workflowId: "project/build",
  workflowInput: { mode: "deep" },
  source: "project",
};

test("workflow presets are split from chat chips", () => {
  const all = [agent, workflow];
  expect(chatPresetsOf(all)).toEqual([agent]);
  expect(workflowPresetsOf(all)).toEqual([workflow]);
});

test("form values overlay the base workflow input", () => {
  expect(buildPresetWorkflowInput(workflow, { mode: "fast", tags: ["a"] })).toEqual({
    mode: "fast",
    tags: ["a"],
    prompt: "fast",
  });
});

test("a canvas-bound preset is detected by title or id", () => {
  expect(presetBindsCanvas(workflow)).toBe(false);
  expect(presetBindsCanvas({ ...workflow, canvasTitle: "Стенд" })).toBe(true);
  expect(presetBindsCanvas({ ...workflow, canvasId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" })).toBe(
    true,
  );
});

test("preset Field tags become Canvas workflow fields", () => {
  expect(
    canvasFieldsFromPresetForm(
      `<IntelligentForm summary="Демо Canvas" submit="Запустить"><Field type="text" name="topic" label="Тема" initial="Демо Canvas" /><Field type="number" name="delayMs" label="Пауза шага, мс" :min="0" :max="3000" :step="50" :initial="400" /><Field type="switch" name="askConfirm" label="Спросить подтверждение" :initial="true" /></IntelligentForm>`,
    ),
  ).toEqual([
    { name: "topic", label: "Тема", type: "text", initial: "Демо Canvas" },
    {
      name: "delayMs",
      label: "Пауза шага, мс",
      type: "number",
      min: 0,
      max: 3000,
      step: 50,
      initial: 400,
    },
    { name: "askConfirm", label: "Спросить подтверждение", type: "switch", initial: true },
  ]);
  const release = canvasFieldsFromPresetForm(
    `<IntelligentForm><Field type="checks" name="steps" label="Этапы релиза" :options="['1) CI','2) npm']" :initial="['1) CI','2) npm']" /><Field type="segmented" name="bump" label="Обновление версии" :options="['патч','минор']" initial="минор" /><Field type="textarea" name="comment" label="Комментарий" hint="Что важно учесть" :rows="3" /></IntelligentForm>`,
  );
  expect(release.map((field) => field.name)).toEqual(["steps", "bump", "comment"]);
  expect(release[0]).toMatchObject({ type: "checks", options: ["1) CI", "2) npm"] });
  expect(release[2]).toMatchObject({ type: "textarea", hint: "Что важно учесть" });
});

test("a canvas workflow block is matched by workflowId", () => {
  const doc = {
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    title: "Публикация",
    revision: 1,
    blocks: [
      { id: "heading", type: "heading" },
      { id: "run", type: "workflow", workflowId: "project/build" },
    ],
  };
  expect(matchingCanvasWorkflowBlock(doc, "project/build")).toBe("run");
  expect(matchingCanvasWorkflowBlock(doc, "project/build", "run")).toBe("run");
  expect(matchingCanvasWorkflowBlock(doc, "project/other", "run")).toBeUndefined();
  expect(matchingCanvasWorkflowBlock(doc, "project/build", "heading")).toBeUndefined();
});

test("canvasFieldsFromPresetForm handles prototype names, > in quotes, entities, and non-bound initials", () => {
  const fields = canvasFieldsFromPresetForm(
    `<IntelligentForm>
      <Field name="constructor" label="Bad 1" />
      <Field name="toString" label="Bad 2" />
      <Field name="__proto__" label="Bad 3" />
      <Field name="prototype" label="Bad 4" />
      <Field type="text" name="note" label="Note &amp; Hint" hint="a -> b" placeholder="x &gt; 0" initial="say &quot;hi&quot;" />
      <Field type="number" name="count" label="Count" initial="42" min="0" max="100" />
      <Field type="number" name="badCount" label="Bad count" initial="abc" />
      <Field type="switch" name="dryRun" label="Dry run" initial="true" />
      <Field type="switch" name="badSwitch" label="Bad switch" initial="yes" />
    </IntelligentForm>`,
  );
  expect(fields).toEqual([
    {
      name: "note",
      label: "Note & Hint",
      type: "text",
      hint: "a -> b",
      placeholder: "x > 0",
      initial: 'say "hi"',
    },
    { name: "count", label: "Count", type: "number", initial: 42, min: 0, max: 100 },
    { name: "badCount", label: "Bad count", type: "number" },
    { name: "dryRun", label: "Dry run", type: "switch", initial: true },
    { name: "badSwitch", label: "Bad switch", type: "switch" },
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(data) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

test("preparePresetCanvas creates once without redundant patch and skips patch when key order differs", async () => {
  const calls = [];
  const createdDoc = {
    id: "canvas-1",
    title: "Стенд",
    revision: 1,
    blocks: [
      { id: "heading", type: "heading", text: "Сборка" },
      { id: "brief", type: "text", text: "Описание пресета" },
      // Deliberately different key order from watchBlock() to simulate Zod output
      {
        showResult: true,
        showRun: true,
        showAsk: true,
        input: { prompt: "fast", mode: "deep" },
        fields: [{ initial: "fast", type: "text", label: "Режим", name: "mode" }],
        label: "Сборка",
        workflowId: "project/build",
        type: "workflow",
        id: "run",
      },
    ],
  };
  let exists = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init = {}) => {
      const method = init.method ?? "GET";
      calls.push({ method, url: String(url), body: init.body ? JSON.parse(init.body) : undefined });
      if (method === "GET" && String(url).endsWith("/canvases")) {
        return jsonResponse(
          exists ? [{ id: createdDoc.id, title: createdDoc.title, revision: 1 }] : [],
        );
      }
      if (method === "POST") {
        exists = true;
        return jsonResponse(createdDoc);
      }
      if (method === "GET" && String(url).endsWith("/canvases/canvas-1")) {
        return jsonResponse(createdDoc);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    }),
  );

  const preset = {
    ...workflow,
    description: "Описание пресета",
    canvasTitle: "Стенд",
    form: `<IntelligentForm><Field type="text" name="mode" label="Режим" initial="fast" /></IntelligentForm>`,
  };

  await expect(preparePresetCanvas(preset, "proj-1")).resolves.toEqual({
    id: "canvas-1",
    title: "Стенд",
  });
  expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);

  calls.length = 0;
  await expect(preparePresetCanvas(preset, "proj-1")).resolves.toEqual({
    id: "canvas-1",
    title: "Стенд",
  });
  expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
});

test("preparePresetCanvas preserves custom workflow fields when preset has no form and places brief after heading", async () => {
  const patches = [];
  const doc = {
    id: "canvas-2",
    title: "Кастом",
    revision: 3,
    blocks: [
      { id: "heading", type: "heading", text: "Кастом" },
      {
        id: "run",
        type: "workflow",
        workflowId: "project/build",
        label: "Моя кнопка",
        fields: [{ name: "custom", label: "Своё поле", type: "text" }],
        showAsk: true,
        showRun: true,
        showResult: false,
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init = {}) => {
      const method = init.method ?? "GET";
      if (method === "GET") return jsonResponse(doc);
      if (method === "PUT") {
        const body = JSON.parse(init.body);
        patches.push(body);
        return jsonResponse({ ...doc, revision: 4 });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    }),
  );

  await preparePresetCanvas(
    {
      ...workflow,
      description: "Важное пояснение",
      canvasId: "canvas-2",
    },
    "proj-1",
  );

  expect(patches).toHaveLength(1);
  expect(patches[0].order).toEqual(["heading", "brief", "run"]);
  const updatedRun = patches[0].upsert.find((item) => item.id === "run");
  expect(updatedRun).toMatchObject({
    label: "Моя кнопка",
    fields: [{ name: "custom", label: "Своё поле", type: "text" }],
    showResult: false,
  });
});

test("Canvas preset opens the task instance returned by the server", async () => {
  const template = { id: "template", title: "Шаблон", revision: 1, blocks: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init = {}) => {
      if (init.method === "POST") {
        expect(JSON.parse(init.body).canvas).toMatchObject({ id: "template", newTask: true });
        return jsonResponse({ run: { id: "run", canvas: { id: "instance" } } });
      }
      if (url.endsWith("/instance")) throw new Error("Instance unavailable");
      return jsonResponse(template);
    }),
  );
  await expect(
    executeWorkflowPreset({ ...workflow, canvasId: "template" }, "proj", {}),
  ).resolves.toEqual({ kind: "canvas", id: "instance", title: "Шаблон" });
});
