import { expect, test } from "vite-plus/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import {
  composeMessageParts,
  dedupeMessageChips,
  messageText,
  referencedMessageParts,
  sanitizeMessageParts,
} from "../../core/modules/agent-message/index.ts";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import {
  answerWorkflowRun,
  readWorkflowRun,
  startWorkflow,
  userWorkflowsDir,
} from "../modules/workflows/index.ts";
import {
  closeHistoryStore,
  followUpJob,
  forkJob,
  readJob,
  registerAgentBackend,
  retryJob,
  saveAttachment,
  unregisterAgentBackend,
} from "../modules/agent/index.ts";
import { executeLlmStep } from "../modules/workflows/context-llm.ts";
import { registerBuiltinProviders } from "../app/providers.ts";
import { saveProviders, useProviderVault } from "../modules/providers/index.ts";
import { createVault } from "../modules/secrets/index.ts";
import { closeSpendStore } from "../modules/spend/index.ts";

async function poll(check) {
  for (let i = 0; i < 120; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return undefined;
}

async function withWorkflowEnv(tag, run) {
  const previousXdg = process.env.XDG_DATA_HOME;
  const xdg = await mkdtemp(join(tmpdir(), `projector-${tag}-xdg-`));
  const repo = await mkdtemp(join(tmpdir(), `projector-${tag}-repo-`));
  process.env.XDG_DATA_HOME = xdg;
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Parts Test");
  git("config", "user.email", "parts@example.test");
  await writeFile(join(repo, "README.md"), "# Test\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "chore: initial");

  const projectId = `${tag}-project`;
  await mkdir(dataDir(), { recursive: true });
  await writeFile(
    join(dataDir(), "projects.json"),
    JSON.stringify({ projects: [{ id: projectId, name: tag, path: repo, commands: [] }] }),
  );
  await mkdir(userWorkflowsDir(), { recursive: true });

  const received = [];
  const backendId = `fake-${tag}-${Date.now()}`;
  registerAgentBackend(
    {
      id: backendId,
      label: "Fake Parts",
      program: "fake-parts",
      hosted: true,
      isAvailable: () => true,
      async run(request) {
        received.push({ message: request.message, parts: request.parts });
        request.emit("text", { text: "ok" });
        request.emit("done", { text: "ok" });
      },
    },
    { asDefault: false },
  );

  try {
    await run({ projectId, backendId, received, dir: userWorkflowsDir() });
  } finally {
    unregisterAgentBackend(backendId);
    closeHistoryStore();
    closeSpendStore();
    if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousXdg;
    await rm(xdg, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
}

test("dedupeMessageChips, referencedMessageParts, composeMessageParts and sanitizeMessageParts", () => {
  const img1 = { type: "image", id: "0123456789abcdef", name: "screen.png", mime: "image/png" };
  const img2 = { type: "image", id: "fedcba9876543210", name: "screen.png", mime: "image/png" };
  const file = { type: "file", path: "src/app.ts" };
  const unused = { type: "image", id: "1111222233334444", name: "other.png", mime: "image/png" };

  expect(
    dedupeMessageChips([{ type: "text", text: "hi" }, img1, file], [img1, img2, file]),
  ).toEqual([img1, file, img2]);
  expect(
    referencedMessageParts("Посмотри [screen.png] и @src/app.ts", [img1, img2, file, unused]),
  ).toEqual([img1, img2, file]);
  expect(referencedMessageParts("Просто текст без чипов", [img1, file])).toBeUndefined();
  expect(referencedMessageParts("Текст", [unused], [file])).toEqual([file]);

  // Token boundaries: prefixes, punctuation, Unicode, commands and JSON-escaped paths/delimiters.
  const prefixFile = { type: "file", path: "src/app" };
  const cmd = { type: "command", name: "fix" };
  const cyrFile = { type: "file", path: "отчёт" };
  const spacedFile = { type: "file", path: "my docs/spec 1.pdf" };
  const winFile = { type: "file", path: "C:\\work\\spec.txt" };
  const winPrefix = { type: "file", path: "C:\\work" };
  expect(
    referencedMessageParts("Смотри @src/app.ts и @src/app/index.ts", [prefixFile]),
  ).toBeUndefined();
  expect(referencedMessageParts("Смотри @src/app.", [prefixFile])).toEqual([prefixFile]);
  expect(referencedMessageParts('{"task":"@src/app.ts"}', [file])).toEqual([file]);
  expect(referencedMessageParts('{"task":"Проверь @src/app.ts."}', [file])).toEqual([file]);
  expect(referencedMessageParts("(см. @src/app.ts.)", [file])).toEqual([file]);
  expect(referencedMessageParts("«@src/app.ts.» и @src/app.ts...", [file])).toEqual([file]);
  expect(
    referencedMessageParts("Смотри @отчётный.md и текст@src/app.ts", [cyrFile, file]),
  ).toBeUndefined();
  expect(referencedMessageParts("Открой @отчёт.", [cyrFile])).toEqual([cyrFile]);
  expect(
    referencedMessageParts(JSON.stringify({ task: 'Проверь @"my docs/spec 1.pdf"' }), [spacedFile]),
  ).toEqual([spacedFile]);
  expect(
    referencedMessageParts(JSON.stringify({ task: "Проверь @C:\\work\\spec.txt." }), [winFile]),
  ).toEqual([winFile]);
  expect(
    referencedMessageParts(JSON.stringify({ task: "Почини:\n@src/app.ts\nи тесты" }), [file]),
  ).toEqual([file]);
  expect(
    referencedMessageParts(JSON.stringify({ task: 'Проверь "@src/app.ts"\tок' }), [file]),
  ).toEqual([file]);
  expect(
    referencedMessageParts(JSON.stringify({ task: "Почини:\n@C:\\work\\spec.txt\nок" }), [winFile]),
  ).toEqual([winFile]);
  expect(
    referencedMessageParts(JSON.stringify({ task: 'Смотри\n@"my docs/spec 1.pdf"\nок' }), [
      spacedFile,
    ]),
  ).toEqual([spacedFile]);
  expect(referencedMessageParts("Смотри @C:\\work\\notes.txt", [winPrefix])).toBeUndefined();
  expect(
    referencedMessageParts(JSON.stringify({ task: "Смотри @C:\\work\\notes.txt" }), [winPrefix]),
  ).toBeUndefined();
  expect(
    referencedMessageParts(JSON.stringify({ task: "Литерал \\n@src/app.ts" }), [file]),
  ).toBeUndefined();
  expect(referencedMessageParts("См. https://example.com/fix и /fixture", [cmd])).toBeUndefined();
  expect(referencedMessageParts("/fix это", [cmd])).toEqual([cmd]);

  const composed = composeMessageParts("Задача: посмотри @src/app.ts и [screen.png]", [file, img1]);
  expect(composed).toEqual([
    { type: "text", text: "Задача: посмотри " },
    file,
    { type: "text", text: " и " },
    img1,
  ]);
  expect(messageText(composed)).toBe("Задача: посмотри @src/app.ts и [screen.png]");
  expect(composeMessageParts("Только текст", [img1])).toEqual([
    { type: "text", text: "Только текст" },
    { type: "text", text: "\n" },
    img1,
  ]);

  expect(
    sanitizeMessageParts([
      null,
      {},
      { type: "file", path: "" },
      { type: "image", id: "", name: "empty.png", mime: "image/png" },
      { type: "file", path: "src/app.ts", extra: "drop", range: { from: 10, to: 2 } },
      img1,
    ]),
  ).toEqual([file, img1]);
  expect(
    sanitizeMessageParts([{ type: "text", text: "only text" }], { requireChips: true }),
  ).toBeUndefined();
});

test("workflow run delivers launch/ask parts to ctx.agent, followUpJob, forkJob and retryJob", async () => {
  await withWorkflowEnv("wf-parts", async ({ projectId, backendId, received, dir }) => {
    await writeFile(
      join(dir, "parts-flow.mjs"),
      `export default {
        id: "user/parts-flow",
        title: "Parts Flow",
        async run(ctx, input) {
          const first = await ctx.agent({ id: "step-1", backend: ${JSON.stringify(backendId)}, task: "Initial: " + input.task, isolate: true, unattended: true });
          const answer = await ctx.ask({ id: "clarify", prompt: "Уточните" });
          const second = await ctx.agent({ id: "step-2", backend: ${JSON.stringify(backendId)}, task: "Followup: " + answer, parts: [null, { type: "file", path: "" }], unattended: true });
          return { first: first.jobId, second: second.jobId };
        },
      };`,
    );

    const launchParts = [
      { type: "image", id: "0123456789abcdef", name: "bug.png", mime: "image/png" },
      { type: "file", path: "README.md" },
    ];
    const run = await startWorkflow({
      workflowId: "user/parts-flow",
      projectId,
      input: { task: "Почини [bug.png] по @README.md" },
      parts: launchParts,
    });
    await poll(async () => {
      const cur = await readWorkflowRun(run.id);
      return cur?.status === "needs-user" && cur.pending?.stepId === "clarify";
    });

    const answerParts = [
      { type: "image", id: "abcdef0123456789", name: "detail.png", mime: "image/png" },
    ];
    await answerWorkflowRun(
      run.id,
      "Смотри [detail.png]",
      undefined,
      undefined,
      undefined,
      answerParts,
    );
    const final = await poll(async () => {
      const cur = await readWorkflowRun(run.id);
      return cur && (cur.status === "done" || cur.status === "error") ? cur : undefined;
    });

    expect(final?.status).toBe("done");
    expect(final?.parts).toEqual([...launchParts, ...answerParts]);
    expect(received.map((item) => item.parts)).toEqual([launchParts, answerParts]);
    expect((await readJob(final.output.first))?.job.parts).toEqual(launchParts);
    expect((await readJob(final.output.second))?.job.parts).toEqual(answerParts);

    // Follow-up without parts must not resend the original job's parts.
    await followUpJob(final.output.first, "Уточнение без вложений");
    await poll(async () => (await readJob(final.output.first))?.job.status === "done");
    expect(received[2]).toEqual({ message: "Уточнение без вложений", parts: undefined });

    // Fork and retry with edited tasks keep only chips still referenced in the new task.
    const forked = await forkJob(final.output.first, "Форк только по @README.md");
    await poll(async () => (await readJob(forked.id))?.job.status === "done");
    expect(received[3].parts).toEqual([launchParts[1]]);

    const retried = await retryJob(final.output.first, "Почини только [bug.png]", false);
    await poll(async () => (await readJob(retried.id))?.job.status === "done");
    expect(received[4].parts).toEqual([launchParts[0]]);
  });
});

test("sub-workflow ctx.ask parts merge back into parent run for subsequent steps", async () => {
  await withWorkflowEnv("wf-subparts", async ({ projectId, backendId, received, dir }) => {
    await writeFile(
      join(dir, "child-ask.mjs"),
      `export default { id: "user/child-ask", title: "Child Ask", async run(ctx) { return ctx.ask({ id: "child-q", prompt: "Приложите скрин" }); } };`,
    );
    await writeFile(
      join(dir, "parent-flow.mjs"),
      `export default {
        id: "user/parent-flow",
        title: "Parent Flow",
        async run(ctx) {
          const sub = await ctx.workflow("user/child-ask", {}, { id: "ask-sub" });
          await ctx.agent({ id: "after-sub", backend: ${JSON.stringify(backendId)}, task: "После подпроцесса: " + sub, unattended: true });
          return sub;
        },
      };`,
    );

    const parentRun = await startWorkflow({ workflowId: "user/parent-flow", projectId });
    const childRunId = await poll(async () => {
      const step = (await readWorkflowRun(parentRun.id))?.steps.find((s) => s.id === "ask-sub");
      if (!step?.childRunId) return undefined;
      return (await readWorkflowRun(step.childRunId))?.status === "needs-user"
        ? step.childRunId
        : undefined;
    });
    expect(childRunId).toBeTruthy();

    const childImg = {
      type: "image",
      id: "1234567890abcdef",
      name: "child.png",
      mime: "image/png",
    };
    await answerWorkflowRun(childRunId, "Вот [child.png]", undefined, undefined, undefined, [
      childImg,
    ]);
    const final = await poll(async () => {
      const cur = await readWorkflowRun(parentRun.id);
      return cur && (cur.status === "done" || cur.status === "error") ? cur : undefined;
    });

    expect(final?.status).toBe("done");
    expect(final?.parts).toEqual([childImg]);
    expect(received).toHaveLength(1);
    expect(received[0].parts).toEqual([childImg]);
  });
});

test("executeLlmStep loads referenced image attachments into multimodal messages", async () => {
  const previousXdg = process.env.XDG_DATA_HOME;
  const previousFetch = globalThis.fetch;
  const xdg = await mkdtemp(join(tmpdir(), "projector-wf-llm-parts-"));
  process.env.XDG_DATA_HOME = xdg;

  try {
    registerBuiltinProviders();
    const secrets = new Map();
    useProviderVault(
      createVault(
        {
          available: async () => true,
          get: async (key) => secrets.get(key.account),
          set: async (key, _label, value) => void secrets.set(key.account, value),
          delete: async (key) => void secrets.delete(key.account),
        },
        () => undefined,
      ),
    );
    await saveProviders({
      activeProviderId: "fake-openai",
      providers: [
        {
          id: "fake-openai",
          name: "Fake OpenAI",
          kind: "openai",
          url: "https://example.invalid/v1",
          apiKey: "sk-test",
          model: "gpt-test",
        },
      ],
    });
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2d8AAAAASUVORK5CYII=",
      "base64",
    );
    const saved = await saveAttachment(Readable.from([pngBytes]), "image/png", "ui.png");

    let body;
    globalThis.fetch = async (_url, init) => {
      body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
      return Response.json({
        id: "chatcmpl-parts",
        object: "chat.completion",
        created: 1_700_000_000,
        model: "gpt-test",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "вижу картинку" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
      });
    };

    const imgPart = { type: "image", id: saved.id, name: saved.name, mime: saved.mime };
    const result = await executeLlmStep(
      {
        workflowId: "user/llm-parts",
        signal: new AbortController().signal,
        runParts: () => [imgPart, { type: "file", path: "README.md" }],
        onStepUpdate() {},
      },
      "analyze",
      { id: "analyze", prompt: "Опиши [ui.png] и @README.md" },
    );

    expect(result.text).toBe("вижу картинку");
    const content = body?.messages?.find((msg) => msg.role === "user")?.content;
    expect(Array.isArray(content)).toBe(true);
    expect(content.some((item) => item.type === "text" && item.text.includes("[ui.png]"))).toBe(
      true,
    );
    expect(
      content.some(
        (item) =>
          item.type === "image_url" && item.image_url?.url?.startsWith("data:image/png;base64,"),
      ),
    ).toBe(true);
  } finally {
    globalThis.fetch = previousFetch;
    useProviderVault();
    closeSpendStore();
    if (previousXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousXdg;
    await rm(xdg, { recursive: true, force: true });
  }
});
