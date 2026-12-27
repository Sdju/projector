import { expect, test } from "vite-plus/test";
import { createBrowserFixture } from "../../../tests/fixtures/browser-server.mjs";
import { chromium, createChromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><html lang="ru"><head><link rel="icon" href="data:," /></head>
<body><div id="app"></div><script type="module">
import "/packages/client/app/styles.css";
import { createApp, ref } from "vue";
import { registerBuiltinWidgets } from "/packages/client/app/widgets.ts";
import { commandHostKey } from "/packages/client/modules/ui/commands/commands.ts";
import { createCommandService } from "/packages/core/modules/ide/index.ts";
import CanvasTab from "/packages/client/modules/canvas/CanvasTab.vue";

registerBuiltinWidgets();
const projectId = "proj-canvas-rich";
const canvasId = "11111111-1111-1111-1111-111111111111";
const pngBytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2d8AAAAASUVORK5CYII="), (c) => c.charCodeAt(0));
const doc = {
  id: canvasId,
  title: "Задача с вложениями",
  revision: 1,
  blocks: [{
    id: "run", type: "workflow", workflowId: "project/task-team", label: "Запустить", showAsk: true, showResult: true,
    fields: [
      { name: "task", type: "textarea", label: "Задача", placeholder: "Опишите задачу", required: true },
      { name: "title", type: "text", label: "Заголовок", placeholder: "Кратко" },
    ],
  }],
};

let run = null;
window.requests = { start: [], answer: [], opened: [] };
window.fetch = async (url, init = {}) => {
  const href = String(url);
  if (href.startsWith("/api/projects/" + projectId + "/canvases/" + canvasId)) return Response.json(doc);
  if (href.startsWith("/api/projects/" + projectId + "/workspace/root")) return Response.json({ root: "/workspace/demo" });
  if (href.startsWith("/api/projects/" + projectId + "/workspace/paths")) return Response.json({ paths: [{ path: "src/App.vue", directory: false }] });
  if (href.startsWith("/api/projects/" + projectId + "/widgets")) return Response.json({ widgets: [] });
  if (href.startsWith("/api/agent/attachments") && init.method === "POST") {
    const name = new URL(href, location.origin).searchParams.get("name") || "file";
    const type = init.headers?.["Content-Type"] || "";
    return Response.json(
      type.startsWith("image/")
        ? { id: "0123456789abcdef", name, mime: type, path: "/tmp/0123456789abcdef.png" }
        : { id: "fedcba9876543210", name, mime: "application/octet-stream", path: "/tmp/fedcba9876543210/" + name },
    );
  }
  if (href === "/api/agent/attachments/0123456789abcdef") return new Response(pngBytes, { headers: { "Content-Type": "image/png" } });
  if (href === "/api/workflows/runs" && init.method === "POST") {
    const body = JSON.parse(init.body);
    window.requests.start.push(body);
    run = {
      id: "run-rich-1", projectId, workflowId: body.workflowId, workflowTitle: "Task Team",
      status: "needs-user", rev: 2, createdAt: 1, steps: [],
      pending: { stepId: "clarify", prompt: "Уточните детали", createdAt: 2 },
    };
    return Response.json({ run });
  }
  if (href === "/api/workflows/runs/run-rich-1" && !init.method) return Response.json({ run });
  if (href === "/api/workflows/runs/run-rich-1/answer" && init.method === "POST") {
    window.requests.answer.push(JSON.parse(init.body));
    run = { ...run, status: "done", rev: 3, pending: undefined, output: "Принято" };
    return Response.json({ run });
  }
  return Response.json({});
};

const service = createCommandService();
const app = createApp(CanvasTab, {
  projectId,
  canvasId,
  async execute(id, args) { window.requests.opened.push({ id, args }); },
});
app.provide(commandHostKey, { revision: ref(0), createScope: (id, context) => service.createScope(id, context) });
app.mount("#app");
window.fixture = { ready: true };
</script></body></html>`;

test(
  "Canvas text/textarea fields and question inputs reuse AgentInput with files, images and @mentions",
  { skip: !chromium, timeout: 60000, retry: 1 },
  async ({ onTestFinished }) => {
    const fixture = await createBrowserFixture({ pages: { "/__canvas-rich": html } });
    onTestFinished(() => fixture.close());
    const browser = await createChromium(fixture.directory);
    onTestFinished(() => browser.close());
    await browser.viewport(820, 760);
    await browser.open(fixture.url("/__canvas-rich"));

    const result = await browser.evaluate(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const until = async (fn) => {
        for (let i = 0; i < 160; i++) { if (fn()) return; await wait(30); }
        throw new Error("Timed out: " + fn);
      };
      const pastePng = (el, name) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" }));
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      };
      const mouseDown = (sel) => document.querySelector(sel).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));

      await until(() => document.querySelectorAll(".rich-input .cm-content").length === 2);
      const taskEditor = document.querySelector('[data-field-name="task"] .cm-content');
      taskEditor.focus();

      // 1. @mention -> file chip
      document.execCommand("insertText", false, "Проверь @App");
      await until(() => document.querySelector(".suggestion"));
      mouseDown(".suggestion");
      await until(() => document.querySelector('[data-field-name="task"] .composer-chip.file'));

      // 2. Paste image -> thumbnail chip
      pastePng(taskEditor, "mockup.png");
      await until(() => document.querySelector('[data-field-name="task"] .composer-chip.image img.chip-thumb'));

      // 3. Attach file via file picker -> file chip
      const fileInput = document.querySelector('[data-field-name="task"] input[type="file"]');
      const fileTransfer = new DataTransfer();
      fileTransfer.items.add(new File(["hello"], "spec.pdf", { type: "application/pdf" }));
      fileInput.files = fileTransfer.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await until(() => document.querySelectorAll('[data-field-name="task"] .composer-chip.file').length === 2);

      // 4. Open image modal & open file chip
      mouseDown('[data-field-name="task"] .composer-chip.image');
      await until(() => document.querySelector("dialog[open] img, .image-modal img"));
      const modalAlt = document.querySelector("dialog[open] img, .image-modal img")?.getAttribute("alt");
      document.querySelector("dialog[open] button, .image-modal button")?.click();
      mouseDown('[data-field-name="task"] .composer-chip.file');
      await until(() => window.requests.opened.length >= 1);

      // 5. Fill single-line text field & submit workflow
      const titleEditor = document.querySelector('[data-field-name="title"] .cm-content');
      titleEditor.focus();
      document.execCommand("insertText", false, "Релиз");
      await wait(60);
      document.querySelector('[data-command="ide.canvas.workflow.run"]').click();
      await until(() => window.requests.start.length === 1);

      // 6. Answer free-text CanvasQuestion with pasted image
      await until(() => document.querySelector(".question .rich-input .cm-content"));
      const qEditor = document.querySelector(".question .rich-input .cm-content");
      qEditor.focus();
      document.execCommand("insertText", false, "Вот скрин ");
      await wait(40);
      pastePng(qEditor, "answer.png");
      await until(() => document.querySelector(".question .composer-chip.image"));
      document.querySelector('[data-command="ide.canvas.workflow.answer"]').click();
      await until(() => window.requests.answer.length === 1);

      return { modalAlt, opened: window.requests.opened, start: window.requests.start[0], answer: window.requests.answer[0] };
    })()`);

    expect(result.modalAlt).toBe("mockup.png");
    expect(result.opened[0]).toMatchObject({
      id: "ide.editor.path.open",
      args: { path: "src/App.vue", directory: false },
    });
    expect(result.start.input.title).toBe("Релиз");
    expect(result.start.input.task).toContain("@src/App.vue");
    expect(result.start.input.task).toContain("[mockup.png]");
    expect(result.start.input.task).toContain("@/tmp/fedcba9876543210/spec.pdf");
    expect(result.start.parts).toEqual([
      { type: "file", path: "src/App.vue", directory: false },
      { type: "image", id: "0123456789abcdef", name: "mockup.png", mime: "image/png" },
      { type: "file", path: "/tmp/fedcba9876543210/spec.pdf" },
    ]);
    expect(result.answer.value).toContain("Вот скрин [answer.png]");
    expect(result.answer.parts).toEqual([
      { type: "image", id: "0123456789abcdef", name: "answer.png", mime: "image/png" },
    ]);
    expect(browser.errors).toEqual([]);
  },
);
