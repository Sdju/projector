import { expect } from "vite-plus/test";
import { browserTest } from "../../../tests/fixtures/browser-test.mjs";
import { chromium } from "../../../tests/fixtures/chromium-driver.mjs";

const html = `<!doctype html><link rel="icon" href="data:,">
<div id="app" style="height:640px"></div>
<script type="module">
import "/packages/client/app/styles.css";
import { createApp, h, provide } from "vue";
import { createCommandService } from "/packages/core/modules/ide/index.ts";
import { registerBuiltinClientAgents } from "/packages/client/app/agents.ts";
import {
  createReviewSession,
  registerReviewCommands,
  reviewSessionKey,
  ReviewTab,
} from "/packages/client/modules/workspace/modules/review/index.ts";

registerBuiltinClientAgents();

const fixture = window.fixture = { posts: [], opened: [], errors: [], failNext: false, ready: false };
const roles = [
  { id: "reviewer", name: "reviewer", displayName: "Ревьюер", kind: "chat", agent: "codex", selection: { model: "fast" }, inherited: false },
  { id: "isolated", name: "isolated", displayName: "Изолированная", kind: "chat", agent: "codex", isolate: true, selection: {}, inherited: false },
  { id: "builtin-role", name: "builtin-role", kind: "chat", agent: "projector", selection: {}, inherited: false },
];
const reply = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });
window.fetch = async (url, init = {}) => {
  const href = String(url);
  const method = init.method || "GET";
  if (href === "/api/agent/roles") return reply({ roles, file: "/tmp/roles.json" });
  if (href.startsWith("/api/agent/project-roles")) {
    return reply({ projectId: "p1", path: "/project", file: "", exists: false, trusted: false, roles: [] });
  }
  if (href === "/api/agent/jobs" && method === "POST") {
    const body = JSON.parse(init.body);
    fixture.posts.push(body);
    if (fixture.failNext) {
      fixture.failNext = false;
      return reply({ error: "Сервер недоступен" }, false);
    }
    return reply({
      job: {
        id: "aaaaaaaaaaaa",
        backend: body.backend,
        task: body.task,
        projectId: "p1",
        cwd: "/project",
        unattended: false,
        status: "queued",
        rev: 1,
        createdAt: Date.now(),
        files: [],
        pending: [],
      },
    });
  }
  return reply({ error: href }, false);
};

const session = createReviewSession({}, { openJob: (id) => fixture.opened.push(id) });
session.add({ path: "src/app.ts", from: 12, to: 14, text: "Пустой массив" });
session.add({ path: "src/bar.ts", from: 8, to: 8, text: "Опечатка" });
const sdk = createCommandService();
const scope = sdk.createScope("editor", () => ({ surface: "editor", projectId: "p1" }));
registerReviewCommands({
  projectId: "p1",
  review: session,
  register: (id, title, run, enabled, requires, meta) =>
    scope.registerCommand({
      id,
      title,
      run,
      enabled: (args) => (!requires || requires === "git" || requires === "agent") && enabled(args),
      ...meta,
    }),
  openTab: () => {},
  openFile: () => {},
  run: async (id, args) => scope.executeCommand(id, args),
});
const run = (id, args) =>
  scope.executeCommand(id, args).catch((error) => {
    fixture.errors.push(String(error));
  });
createApp({
  setup() {
    provide(reviewSessionKey, session);
    return () => h(ReviewTab, { projectId: "p1", run });
  },
}).mount("#app");
fixture.ready = true;
</script>`;

const reviewJobTest = browserTest(() => ({ pages: { "/review-job": html } }));

reviewJobTest(
  "review tab sends a remark batch to an explicit background job and opens it",
  { skip: !chromium, timeout: 45000, retry: 1 },
  async ({ session: { browser, fixture } }) => {
    await browser.open(fixture.url("/review-job"));
    await browser.viewport(900, 800);
    const result = await browser.evaluate(`(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const until = async (check, label) => {
        for (let i = 0; i < 220; i++) {
          if (await check()) return;
          await wait(30);
        }
        throw new Error("Timed out: " + label);
      };
      const button = (text) => [...document.querySelectorAll("button")].find((item) => item.textContent.includes(text));
      await until(() => button("Исправить в фоне"), "review job action");
      button("Исправить в фоне").click();
      await until(() => document.querySelector("dialog.review-job-dialog[open]"), "job dialog");
      const dialog = document.querySelector("dialog.review-job-dialog");
      const warning = dialog.textContent;
      if (!warning.includes("текущей папке")) throw new Error("missing current folder warning");
      if (!warning.includes("изолированной копией")) throw new Error("missing isolated copy warning");
      await until(() => !dialog.querySelector("select").disabled && [...dialog.querySelector("select").options].some((option) => option.textContent.includes("Ревьюер")), "executors loaded");
      const select = dialog.querySelector("select");
      if ([...select.options].some((option) => option.textContent.includes("Изолированная"))) {
        throw new Error("isolated role must not be offered");
      }
      const submit = () => dialog.querySelector('button[type="submit"]');
      if (!submit().disabled) throw new Error("submit must require an explicit executor");
      const reviewer = [...select.options].find((option) => option.textContent.includes("Ревьюер"));
      select.value = reviewer.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await until(() => !submit().disabled, "submit enabled");

      window.fixture.failNext = true;
      submit().click();
      await until(() => window.fixture.posts.length === 1, "first launch request");
      await until(() => dialog.textContent.includes("Сервер недоступен"), "launch error");
      if (!dialog.open) throw new Error("dialog closed after error");
      if (!document.body.textContent.includes("2 замечания")) throw new Error("remarks lost after error");

      submit().click();
      await until(() => window.fixture.posts.length === 2, "retry launch request");
      await until(() => !dialog.open, "dialog closed after success");
      await until(() => window.fixture.opened.length === 1, "job opened after success");
      const launched = window.fixture.posts[1];
      if (launched.role !== "reviewer" || launched.backend !== "codex" || launched.isolate !== false) {
        throw new Error("unexpected job body: " + JSON.stringify(launched));
      }
      if (!launched.task.includes("src/app.ts:12–14\\nПустой массив") || !launched.task.includes("Замечания ревью:")) {
        throw new Error("task is not formatReviewMessage: " + launched.task);
      }
      if (JSON.stringify(window.fixture.posts[0]) !== JSON.stringify(launched)) {
        throw new Error("retry changed the job payload");
      }

      const badge = document.querySelector('button[data-command="ide.review.job.open"]');
      if (!badge) throw new Error("job link is missing");
      badge.click();
      await until(() => window.fixture.opened.length === 2, "job link opens the job");

      button("Исправить в фоне").click();
      await until(() => document.querySelector("dialog.review-job-dialog[open]"), "second dialog");
      await until(() => !dialog.querySelector("select").disabled, "second select ready");
      const again = [...dialog.querySelector("select").options].find((option) => option.textContent.includes("Ревьюер"));
      dialog.querySelector("select").value = again.value;
      dialog.querySelector("select").dispatchEvent(new Event("change", { bubbles: true }));
      await until(() => !submit().disabled, "second submit enabled");
      submit().click();
      await until(() => !dialog.open && window.fixture.opened.length === 3, "duplicate opens existing job");
      if (window.fixture.posts.length !== 2) throw new Error("duplicate launch created another job");
      return {
        posts: window.fixture.posts.length,
        opened: window.fixture.opened.length,
        errors: window.fixture.errors,
        role: launched.role,
        backend: launched.backend,
        isolate: launched.isolate,
        warning: true,
        link: true,
      };
    })()`);
    expect(result).toMatchObject({
      posts: 2,
      opened: 3,
      role: "reviewer",
      backend: "codex",
      isolate: false,
      warning: true,
      link: true,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("Сервер недоступен");
  },
);
