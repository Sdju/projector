import { expect, test, vi } from "vite-plus/test";
import release from "../../../.projector/workflows/release-projector.ts";

const head = "db808bba38699653438401fe2d3158d187b036de";
const oldHead = "6f1d114ec3a72017c485c943f908f0d86ca5ecf5";
const fixedHead = "13d652ce11f3eba408be6d6a8ba38a79b1826446";
const success = ["Check", "Windows", "macOS"].map((workflowName, index) => ({
  databaseId: index + 1,
  workflowName,
  headSha: head,
  headBranch: "master",
  displayTitle: "Исправление CI",
  status: "completed",
  conclusion: "success",
  url: `https://example.com/runs/${index + 1}`,
}));

const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });

function workflowContext(listRuns) {
  let currentHead = head;
  const ctx = {
    git: {
      branch: async () => "master",
      status: async () => [],
      log: async () => [{ hash: currentHead, subject: "Исправление CI" }],
    },
    fs: { read: async () => '{"version":"0.15.0"}' },
    shell: vi.fn(async (command, args) => {
      if (command === "vp" || command === "node" || args[1] === "watch") return ok();
      if (command === "git") {
        if (args[0] === "diff") return { code: 1, stdout: "", stderr: "" };
        if (args[0] === "commit") currentHead = fixedHead;
        return ok();
      }
      return listRuns(args);
    }),
    agent: vi.fn(async () => ({ jobId: "fix-ci", files: ["fix.ts"], result: "", status: "done" })),
    ask: vi.fn(async () => "stop"),
    dag: async (nodes) => {
      const results = {};
      for (const [id, node] of Object.entries(nodes)) {
        results[id] = await node.run(results, ctx);
      }
      return results;
    },
    loop: async ({ run, initial }) => {
      const result = await run(initial, ctx, 1);
      return { value: result.value, iterations: 1, exhausted: !result.done };
    },
    step: async (_id, run) => run(),
  };
  return ctx;
}

const runCi = (ctx) => release.run(ctx, release.input.parse({ steps: ["ci"], maxCiIterations: 1 }));

test("release ignores GitHub Actions failures from older commits", async () => {
  const stale = success.slice(0, 2).map((run) => ({
    ...run,
    headSha: oldHead,
    conclusion: "failure",
  }));
  const ctx = workflowContext(() => ok(JSON.stringify([...success, ...stale])));

  expect(await runCi(ctx)).toMatchObject({ ci: { green: true } });
  expect(ctx.agent).not.toHaveBeenCalled();
  expect(ctx.shell.mock.calls.filter(([command]) => command === "gh")).toEqual(
    expect.arrayContaining([
      ["gh", expect.arrayContaining(["--branch", "master", "--commit", head]), expect.any(Object)],
    ]),
  );
});

test("release waits for the latest unfinished run on the current commit", async () => {
  const [check, ...otherRuns] = success;
  const pending = { ...check, databaseId: 11, status: "in_progress", conclusion: "" };
  let reads = 0;
  const ctx = workflowContext(() =>
    ok(JSON.stringify(++reads <= 2 ? [pending, ...success] : [check, ...otherRuns])),
  );

  expect(await runCi(ctx)).toMatchObject({ ci: { green: true } });
  expect(ctx.shell).toHaveBeenCalledWith(
    "gh",
    ["run", "watch", "11", "--compact"],
    expect.any(Object),
  );
  expect(ctx.agent).not.toHaveBeenCalled();
});

test("release sends a completed failure on the current commit to the agent", async () => {
  const [check, ...otherRuns] = success;
  const failed = { ...check, conclusion: "failure" };
  const ctx = workflowContext(() => ok(JSON.stringify([failed, ...otherRuns])));

  expect(await runCi(ctx)).toMatchObject({
    status: "stopped-at-ci",
    ciSummary: { green: false, gateCode: 0 },
  });
  expect(ctx.agent).toHaveBeenCalledTimes(1);
  const [{ task }] = ctx.agent.mock.calls[0];
  const reported = task.slice(task.indexOf("\n[") + 1, task.indexOf("\nПосмотри логи"));
  expect(JSON.parse(reported)).toEqual([failed]);
});

test("release commits and pushes a CI fix before reading Actions for the new SHA", async () => {
  const runsFor = (sha, conclusion) => success.map((run) => ({ ...run, headSha: sha, conclusion }));
  const ctx = workflowContext((args) => {
    const sha = args[args.indexOf("--commit") + 1];
    return ok(JSON.stringify(runsFor(sha, sha === fixedHead ? "success" : "failure")));
  });
  ctx.loop = async ({ run, initial }) => {
    let state = initial;
    for (let iteration = 1; iteration <= 2; iteration += 1) {
      const result = await run(state, ctx, iteration);
      if (result.done) return { value: result.value, iterations: iteration, exhausted: false };
      state = result.next;
    }
    throw new Error("CI loop did not finish");
  };

  expect(await runCi(ctx)).toMatchObject({ ci: { green: true, iterations: 2 } });
  expect(ctx.shell).toHaveBeenCalledWith(
    "git",
    ["commit", "--only", "-m", "fix(ci): исправить пайплайны перед релизом", "--", "fix.ts"],
    expect.any(Object),
  );
  expect(ctx.shell).toHaveBeenCalledWith(
    "git",
    ["push", "origin", "HEAD:master"],
    expect.any(Object),
  );
  const commitQueries = ctx.shell.mock.calls
    .filter(([command, args]) => command === "gh" && args[1] === "list")
    .map(([, args]) => args[args.indexOf("--commit") + 1]);
  expect(commitQueries).toEqual([head, head, fixedHead]);
});

test("release retries the commit container after a pre-commit segmentation fault", async () => {
  const runsFor = (sha, conclusion) => success.map((run) => ({ ...run, headSha: sha, conclusion }));
  const ctx = workflowContext((args) => {
    const sha = args[args.indexOf("--commit") + 1];
    return ok(JSON.stringify(runsFor(sha, sha === fixedHead ? "success" : "failure")));
  });
  const shell = ctx.shell;
  let commits = 0;
  ctx.shell = vi.fn(async (command, args, options) => {
    if (command === "git" && args[0] === "commit" && ++commits === 1) {
      return { code: 139, stdout: "", stderr: "vp staged: segmentation fault" };
    }
    return shell(command, args, options);
  });
  ctx.loop = async ({ run, initial }) => {
    let state = initial;
    for (let iteration = 1; iteration <= 2; iteration += 1) {
      const result = await run(state, ctx, iteration);
      if (result.done) return { value: result.value, iterations: iteration, exhausted: false };
      state = result.next;
    }
    throw new Error("CI loop did not finish");
  };

  expect(await runCi(ctx)).toMatchObject({ ci: { green: true, iterations: 2 } });
  expect(commits).toBe(2);
  expect(ctx.ask).not.toHaveBeenCalled();
});

test("release continues without a commit when CI is green after the agent changed no files", async () => {
  const [check, ...otherRuns] = success;
  const failed = { ...check, conclusion: "failure" };
  let reads = 0;
  const ctx = workflowContext(() =>
    ok(JSON.stringify(++reads === 1 ? [failed, ...otherRuns] : success)),
  );
  ctx.agent.mockResolvedValue({ jobId: "fix-ci", files: [], result: "Готово", status: "done" });

  expect(await runCi(ctx)).toMatchObject({ ci: { green: true } });
  expect(ctx.ask).not.toHaveBeenCalled();
  expect(
    ctx.shell.mock.calls.filter(
      ([command, args]) => command === "git" && (args[0] === "add" || args[0] === "commit"),
    ),
  ).toHaveLength(0);
});

test("release reports CI instead of throwing when the agent changed no files and CI stays red", async () => {
  const [check, ...otherRuns] = success;
  const failed = { ...check, conclusion: "failure" };
  const ctx = workflowContext(() => ok(JSON.stringify([failed, ...otherRuns])));
  ctx.agent.mockResolvedValue({ jobId: "fix-ci", files: [], result: "Готово", status: "done" });

  expect(await runCi(ctx)).toMatchObject({
    status: "stopped-at-ci",
    ciSummary: { green: false, issue: expect.stringContaining("Check") },
  });
  expect(
    ctx.shell.mock.calls.filter(
      ([command, args]) => command === "git" && (args[0] === "add" || args[0] === "commit"),
    ),
  ).toHaveLength(0);
});

test.each([
  ["missing", ok(JSON.stringify(success.slice(0, 2))), "macOS"],
  ["unavailable", { code: 1, stdout: "", stderr: "HTTP 502" }, "HTTP 502"],
  ["malformed", ok("{}"), "Не удалось разобрать вывод"],
])("release reports %s GitHub Actions results", async (_label, result, reason) => {
  const ctx = workflowContext(() => result);

  expect(await runCi(ctx)).toMatchObject({
    status: "stopped-at-ci",
    ciSummary: { green: false, issue: expect.stringContaining(reason) },
  });
  expect(ctx.ask).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: expect.stringContaining(reason) }),
  );
  expect(ctx.agent).not.toHaveBeenCalled();
});

const publishVersion = "0.16.0";
const publishRun = {
  databaseId: 477,
  status: "completed",
  conclusion: "success",
  url: "https://example.com/runs/477",
};

function publishContext({ listed = [publishRun], viewed = publishRun, npm } = {}) {
  const ctx = {
    git: {
      branch: async () => "master",
      status: async () => [],
      log: async () => [{ hash: head, subject: "chore(release): 0.16.0" }],
    },
    fs: { read: async () => `{"version":"${publishVersion}"}` },
    shell: vi.fn(async (command, args, options) => {
      if (command === "node") return ok();
      if (command === "npm") return npm?.(args, options) ?? ok(`${publishVersion}\n`);
      if (command === "gh" && args[1] === "list") return ok(JSON.stringify(listed));
      if (command === "gh" && args[1] === "watch") return ok();
      if (command === "gh" && args[1] === "view") return ok(JSON.stringify(viewed));
      throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
    }),
    agent: vi.fn(async () => ({
      jobId: "publish-job",
      status: "done",
      result: "Все пакеты успешно опубликованы",
      files: [],
    })),
    ask: vi.fn(async () => "publish"),
    dag: async (nodes) => {
      const results = {};
      for (const [id, node] of Object.entries(nodes)) {
        results[id] = await node.run(results, ctx);
      }
      return results;
    },
    step: async (_id, run) => run(),
  };
  return ctx;
}

const runNpm = (ctx) => release.run(ctx, release.input.parse({ steps: ["npm"] }));

test("release waits for publish.yml and verifies every package in npm", async () => {
  const ctx = publishContext({
    listed: [{ ...publishRun, status: "in_progress", conclusion: "" }],
  });

  expect(await runNpm(ctx)).toMatchObject({
    npm: { published: true, runUrl: publishRun.url },
  });
  expect(ctx.shell).toHaveBeenCalledWith(
    "gh",
    ["run", "watch", "477", "--compact", "--exit-status"],
    expect.any(Object),
  );
  const npmCalls = ctx.shell.mock.calls.filter(([command]) => command === "npm");
  expect(npmCalls.map(([, args]) => args[1])).toEqual([
    "@ai-projector/ide@0.16.0",
    "@ai-projector/native@0.16.0",
    "@ai-projector/hub@0.16.0",
    "@ai-projector/plugin-api@0.16.0",
  ]);
  expect(npmCalls.map(([, , options]) => options.cwd)).toEqual([
    "packages/ide",
    "packages/native",
    "packages/hub",
    "packages/plugin-api",
  ]);
});

test("release reports publish.yml failure despite the agent reporting success", async () => {
  const failed = { ...publishRun, conclusion: "failure" };
  const ctx = publishContext({ listed: [failed], viewed: failed });

  expect(await runNpm(ctx)).toMatchObject({
    npm: { published: false, issue: expect.stringContaining("completed/failure") },
    manualSteps: [expect.stringContaining("Завершить публикацию")],
  });
  expect(ctx.shell.mock.calls.filter(([command]) => command === "npm")).toHaveLength(0);
});

test("release reports missing npm versions without failing the workflow", async () => {
  const ctx = publishContext({
    npm: () => ({ code: 1, stdout: "", stderr: "404 Not Found" }),
  });

  expect(await runNpm(ctx)).toMatchObject({
    npm: { published: false, issue: expect.stringContaining("npm не подтвердил публикацию") },
  });
  expect(ctx.shell.mock.calls.filter(([command]) => command === "node")).toHaveLength(11);
});

test("release skips npm after a version failure and still updates Hub", async () => {
  const ctx = publishContext();
  ctx.agent
    .mockRejectedValueOnce(new Error("version agent unavailable"))
    .mockResolvedValueOnce({ jobId: "hub-job", status: "done", result: "Hub updated", files: [] });

  expect(
    await release.run(ctx, release.input.parse({ steps: ["version", "npm", "hub"] })),
  ).toMatchObject({
    versionStep: { updated: false, issue: "version agent unavailable" },
    npm: { published: false, skipped: true },
    hub: { updated: true, jobId: "hub-job" },
    manualSteps: [
      expect.stringContaining("version agent unavailable"),
      expect.stringContaining("повторить публикацию"),
    ],
  });
  expect(ctx.ask).not.toHaveBeenCalled();
});
