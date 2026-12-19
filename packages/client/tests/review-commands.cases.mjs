import { afterEach, expect, onTestFinished, test, vi } from "vite-plus/test";
import { createCommandService } from "../../core/modules/ide/index.ts";
import { registerBuiltinClientAgents } from "../app/agents.ts";
import { registerChat } from "../modules/agent-core/model/chat-registry.ts";
import { registerReviewCommands } from "../modules/workspace/modules/review/lib/review-commands.ts";
import { loadReviewJobExecutors } from "../modules/workspace/modules/review/lib/review-job.ts";
import {
  formatCommentCount,
  formatFileCount,
  formatLineLabel,
  formatLineRange,
  formatReviewMessage,
  reviewChips,
} from "../modules/workspace/modules/review/lib/review-message.ts";
import { createReviewSession } from "../modules/workspace/modules/review/lib/review-session.ts";

registerBuiltinClientAgents();
afterEach(() => vi.unstubAllGlobals());

const roleFixtures = [
  {
    id: "reviewer",
    name: "reviewer",
    displayName: "Ревьюер",
    kind: "chat",
    agent: "codex",
    selection: { model: "fast" },
    inherited: false,
  },
  {
    id: "isolated",
    name: "isolated",
    displayName: "Изолированная",
    kind: "chat",
    agent: "codex",
    isolate: true,
    selection: {},
    inherited: false,
  },
  {
    id: "builtin-role",
    name: "builtin-role",
    kind: "chat",
    agent: "projector",
    selection: {},
    inherited: false,
  },
];

function jobReply(body, ok = true) {
  const job = {
    id: "aaaaaaaaaaaa",
    backend: body?.backend || "codex",
    task: body?.task || "",
    projectId: body?.projectId || "review-project",
    cwd: "/project",
    unattended: false,
    status: "queued",
    rev: 1,
    createdAt: Date.now(),
    files: [],
    pending: [],
  };
  return { ok, json: async () => (ok ? { job } : body) };
}

function mockJobFetch() {
  const posts = [];
  let failNext = false;
  const fetchMock = vi.fn(async (url, init = {}) => {
    const href = String(url);
    if (href === "/api/agent/roles") {
      return { ok: true, json: async () => ({ roles: roleFixtures, file: "/tmp/roles.json" }) };
    }
    if (href.startsWith("/api/agent/project-roles")) {
      return {
        ok: true,
        json: async () => ({
          projectId: "review-project",
          path: "/project",
          file: "",
          exists: false,
          trusted: false,
          roles: [],
        }),
      };
    }
    if (href === "/api/agent/jobs" && init.method === "POST") {
      const body = JSON.parse(init.body);
      posts.push(body);
      if (failNext) {
        failNext = false;
        return jobReply({ error: "Сервер недоступен" }, false);
      }
      return jobReply(body);
    }
    throw new Error(`Неожиданный запрос: ${href}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    posts,
    failNext: () => {
      failNext = true;
    },
  };
}

function reviewScope(session, projectId = "review-project") {
  const sdk = createCommandService();
  const scope = sdk.createScope("editor", () => ({ surface: "editor", projectId }));
  const opened = [];
  const files = [];
  registerReviewCommands({
    projectId,
    review: session,
    register: (id, title, run, enabled, requires, meta) =>
      scope.registerCommand({
        id,
        title,
        run,
        enabled: (args) =>
          (!requires || requires === "git" || requires === "agent") && enabled(args),
        ...meta,
      }),
    openTab: () => opened.push("review"),
    openFile: (path, from, to, staged) => files.push({ path, from, to, staged }),
    run: async () => {},
  });
  return { scope, opened, files };
}

test("the review message lists each remark with its path and lines", () => {
  expect(formatLineRange(12, 12)).toBe("12");
  expect(formatLineRange(12, 14)).toBe("12–14");
  expect(formatLineLabel(12, 12)).toBe("строка 12");
  expect(formatLineLabel(12, 14)).toBe("строки 12–14");
  expect(formatCommentCount(1)).toBe("1 замечание");
  expect(formatCommentCount(3)).toBe("3 замечания");
  expect(formatCommentCount(5)).toBe("5 замечаний");
  expect(formatFileCount(2)).toBe("2 файла");
  const comments = [
    { id: "a", path: "src/app.ts", from: 12, to: 14, text: "Пустой массив", createdAt: 1 },
    { id: "b", path: "src/bar.ts", from: 8, to: 8, text: "Опечатка", createdAt: 2 },
  ];
  expect(formatReviewMessage(comments)).toBe(
    "Замечания ревью:\n\nsrc/app.ts:12–14\nПустой массив\n\nsrc/bar.ts:8\nОпечатка",
  );
  expect(reviewChips(comments)).toEqual([
    { type: "file", path: "src/app.ts", range: { from: 12, to: 14 } },
    { type: "file", path: "src/bar.ts", range: { from: 8, to: 8 } },
  ]);
});

test("remarks work immediately, separate staged from working side, and support edit/clear", () => {
  const session = createReviewSession();
  const working = session.add({
    path: "src/a.ts",
    from: 2,
    to: 4,
    staged: false,
    snippet: "const a = 1;\nconst b = 2;",
    text: "  проверить  ",
  });
  const staged = session.add({
    path: "src/a.ts",
    from: 10,
    to: 10,
    staged: true,
    text: "индекс",
  });
  expect(working.text).toBe("проверить");
  expect(working.snippet).toBe("const a = 1;\nconst b = 2;");
  expect(session.commentsFor("src/a.ts", false).map((item) => item.id)).toEqual([working.id]);
  expect(session.commentsFor("src/a.ts", undefined).map((item) => item.id)).toEqual([working.id]);
  expect(session.commentsFor("src/a.ts", true).map((item) => item.id)).toEqual([staged.id]);

  const updated = session.update(working.id, "исправлено описание");
  expect(updated.text).toBe("исправлено описание");
  expect(session.clear()).toBe(2);
  expect(session.comments.value).toHaveLength(0);
});

test("review commands add, compose inline, update, open, remove and clear remarks", async () => {
  const session = createReviewSession();
  const { scope, opened, files } = reviewScope(session);

  const composing = await scope.executeCommand("ide.review.comment.add", {
    path: "src/app.ts",
    from: 5,
    staged: false,
  });
  expect(composing).toEqual({
    composing: { path: "src/app.ts", from: 5, to: 5, staged: false },
  });
  expect(files).toEqual([{ path: "src/app.ts", from: 5, to: 5, staged: false }]);
  expect(session.composing.value?.from).toBe(5);

  const added = await scope.executeCommand("ide.review.comment.add", {
    path: "src/app.ts",
    from: 12,
    to: 14,
    text: "граничный случай",
    staged: false,
    snippet: "if (!items.length) return;",
  });
  expect(added.path).toBe("src/app.ts");
  expect(added.from).toBe(12);
  expect(added.snippet).toBe("if (!items.length) return;");

  const updated = await scope.executeCommand("ide.review.comment.update", {
    id: added.id,
    text: "уточнённое замечание",
  });
  expect(updated.text).toBe("уточнённое замечание");

  const openedTab = await scope.executeCommand("ide.review.open");
  expect(opened).toEqual(["review"]);
  expect(openedTab.comments).toBe(1);

  await scope.executeCommand("ide.review.comment.open", { id: added.id });
  expect(files.at(-1)).toEqual({ path: "src/app.ts", from: 12, to: 14, staged: false });

  await scope.executeCommand("ide.review.comment.remove", { id: added.id });
  expect(session.comments.value).toHaveLength(0);

  await scope.executeCommand("ide.review.comment.add", {
    path: "src/app.ts",
    from: 1,
    text: "первое",
  });
  const cleared = await scope.executeCommand("ide.review.clear");
  expect(cleared).toEqual({ removed: 1 });
  expect(session.comments.value).toHaveLength(0);
});

test("sending remarks puts file chips and the message into the open chat and marks sent", async () => {
  const session = createReviewSession();
  session.add({ path: "src/app.ts", from: 12, to: 14, text: "Пустой массив" });
  const chips = [];
  const texts = [];
  const dispose = registerChat({
    key: "review-chat",
    projectId: "review-project",
    visible: () => true,
    attach: async (added) => chips.push(added),
    appendText: async (text) => texts.push(text),
  });
  onTestFinished(dispose);
  const { scope } = reviewScope(session);
  await scope.executeCommand("ide.review.toChat");
  expect(chips).toEqual([[{ type: "file", path: "src/app.ts", range: { from: 12, to: 14 } }]]);
  expect(texts[0]).toContain("src/app.ts:12–14");
  expect(texts[0]).toContain("Пустой массив");
  expect(session.sentAt.value).toBeTypeOf("number");
});

test("comment status and viewed file marks update and reset on signature change", async () => {
  const session = createReviewSession();
  const comment = session.add({ path: "src/app.ts", from: 4, to: 4, text: "Проверить" });
  const { scope } = reviewScope(session);
  await scope.executeCommand("ide.review.comment.status", { id: comment.id, status: "fixed" });
  expect(session.comment(comment.id)?.status).toBe("fixed");
  await scope.executeCommand("ide.review.comment.status", { id: comment.id, status: "open" });
  expect(session.comment(comment.id)?.status).toBeUndefined();

  await scope.executeCommand("ide.review.file.viewed", {
    path: "src/app.ts",
    viewed: true,
    signature: "v1",
  });
  expect(session.isViewed("src/app.ts", "v1")).toBe(true);
  expect(session.isViewed("src/app.ts", "v2")).toBe(false);
});

test("review remarks can be sent to an explicit background job in the current folder", async () => {
  const comments = [
    { path: "src/app.ts", from: 12, to: 14, text: "Пустой массив" },
    { path: "src/bar.ts", from: 8, to: 8, text: "Опечатка" },
  ];
  const session = createReviewSession();
  const openedJobs = [];
  const { scope, opened } = reviewScope(session);
  const { posts } = mockJobFetch();
  await expect(scope.executeCommand("ide.review.toJob")).rejects.toThrow(/недоступна/);
  for (const comment of comments) session.add(comment);

  const dialog = await scope.executeCommand("ide.review.toJob");
  expect(dialog).toEqual({ dialog: true, comments: 2 });
  expect(session.jobDialogOpen.value).toBe(true);
  await scope.executeCommand("ide.review.toJob.cancel");
  expect(session.jobDialogOpen.value).toBe(false);

  const sessionOpen = createReviewSession({}, { openJob: (id) => openedJobs.push(id) });
  for (const comment of comments) sessionOpen.add(comment);
  const withOpen = reviewScope(sessionOpen);
  const result = await withOpen.scope.executeCommand("ide.review.toJob", { agent: "codex" });
  expect(result).toEqual({ job: "aaaaaaaaaaaa", status: "queued", comments: 2 });
  expect(posts).toEqual([
    {
      projectId: "review-project",
      backend: "codex",
      task: formatReviewMessage(sessionOpen.comments.value),
      isolate: false,
    },
  ]);
  expect(posts[0].task).toBe(
    "Замечания ревью:\n\nsrc/app.ts:12–14\nПустой массив\n\nsrc/bar.ts:8\nОпечатка",
  );
  expect(sessionOpen.comments.value).toHaveLength(2);
  expect(sessionOpen.job.value).toMatchObject({
    id: "aaaaaaaaaaaa",
    executor: "Codex",
  });
  expect(openedJobs).toEqual(["aaaaaaaaaaaa"]);
  expect(opened).toEqual([]);

  const reused = await withOpen.scope.executeCommand("ide.review.toJob", { agent: "codex" });
  expect(reused).toEqual({ job: "aaaaaaaaaaaa", reused: true, comments: 2 });
  expect(posts).toHaveLength(1);
  expect(openedJobs).toEqual(["aaaaaaaaaaaa", "aaaaaaaaaaaa"]);

  const openedAgain = await withOpen.scope.executeCommand("ide.review.job.open");
  expect(openedAgain).toEqual({ job: "aaaaaaaaaaaa" });
  expect(openedJobs.at(-1)).toBe("aaaaaaaaaaaa");
});

test("a review job can use a trusted role but rejects isolated roles and isolated launches", async () => {
  const session = createReviewSession({}, { openJob: () => {} });
  session.add({ path: "src/app.ts", from: 3, to: 3, text: "Проверить" });
  const { scope } = reviewScope(session);
  const { posts, fetchMock } = mockJobFetch();
  const executors = await loadReviewJobExecutors("review-project");
  expect(executors.some((item) => item.kind === "role" && item.id === "isolated")).toBe(false);
  expect(executors.some((item) => item.kind === "role" && item.id === "builtin-role")).toBe(false);
  expect(executors.find((item) => item.kind === "role" && item.id === "reviewer")).toMatchObject({
    title: "Ревьюер",
    backend: "codex",
  });
  expect(executors.some((item) => item.kind === "agent" && item.id === "codex")).toBe(true);

  await expect(scope.executeCommand("ide.review.toJob", { role: "isolated" })).rejects.toThrow(
    /изолированной копии/,
  );
  await expect(scope.executeCommand("ide.review.toJob", { agent: "projector" })).rejects.toThrow(
    /внешнего агента/,
  );
  await expect(scope.executeCommand("ide.review.toJob", { role: "missing" })).rejects.toThrow(
    /Неизвестная chat-роль/,
  );
  await expect(
    scope.executeCommand("ide.review.toJob", { agent: "codex", isolate: true }),
  ).rejects.toThrow(/изолированная копия/);
  expect(posts).toHaveLength(0);
  expect(session.comments.value).toHaveLength(1);

  const result = await scope.executeCommand("ide.review.toJob", { role: "reviewer" });
  expect(result).toEqual({ job: "aaaaaaaaaaaa", status: "queued", comments: 1 });
  expect(posts[0]).toEqual({
    projectId: "review-project",
    backend: "codex",
    role: "reviewer",
    task: formatReviewMessage(session.comments.value),
    isolate: false,
  });
  expect(fetchMock).toHaveBeenCalled();
});

test("a failed review job launch keeps remarks and retry works without duplicates", async () => {
  const session = createReviewSession({}, { openJob: () => {} });
  session.add({ path: "src/app.ts", from: 1, to: 1, text: "Первое" });
  const { scope } = reviewScope(session);
  const { posts, failNext } = mockJobFetch();
  failNext();
  await expect(scope.executeCommand("ide.review.toJob", { agent: "codex" })).rejects.toThrow(
    /Сервер недоступен/,
  );
  expect(session.comments.value).toHaveLength(1);
  expect(session.job.value).toBeUndefined();
  expect(session.jobStarting.value).toBe(false);
  expect(session.jobError.value).toBe("Сервер недоступен");

  const first = scope.executeCommand("ide.review.toJob", { agent: "codex" });
  await expect(scope.executeCommand("ide.review.toJob", { agent: "codex" })).rejects.toThrow(
    /недоступна/,
  );
  const launched = await first;
  expect(launched).toEqual({ job: "aaaaaaaaaaaa", status: "queued", comments: 1 });
  expect(posts).toHaveLength(2);
  expect(posts[1].isolate).toBe(false);
  expect(session.comments.value).toHaveLength(1);
  expect(session.job.value?.id).toBe("aaaaaaaaaaaa");
  expect(session.jobError.value).toBe("");
});
