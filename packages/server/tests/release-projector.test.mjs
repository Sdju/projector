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
  let changed = false;
  const ctx = {
    git: {
      branch: async () => "master",
      diff: async () => "+fix",
      status: async () => (changed ? [{ path: "fix.ts" }] : []),
      log: async () => [{ hash: currentHead, subject: "Исправление CI" }],
    },
    fs: { read: async () => '{"version":"0.15.0"}' },
    shell: vi.fn(async (command, args) => {
      if (command === "vp" || command === "node" || args[1] === "watch") return ok();
      if (command === "git") {
        if (args[0] === "ls-remote") return ok(head);
        if (args[0] === "diff") return { code: 1, stdout: "", stderr: "" };
        if (args[0] === "commit") {
          currentHead = fixedHead;
          changed = false;
        }
        return ok();
      }
      return listRuns(args);
    }),
    agent: vi.fn(async () => {
      changed = true;
      return { jobId: "fix-ci", files: ["fix.ts"], result: "", status: "done" };
    }),
    ask: vi.fn(async ({ id }) => (id === "review-ci-fix" ? "approve" : "stop")),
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
    step: async (id, run) => {
      const value = await run();
      if (id === "release-report") ctx.report = value;
      return value;
    },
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

  await expect(runCi(ctx)).rejects.toThrow();
  expect(ctx.report).toMatchObject({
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
    ["push", "origin", `${fixedHead}:refs/heads/master`],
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
  expect(ctx.ask.mock.calls.every(([question]) => question.id === "review-ci-fix")).toBe(true);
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
  expect(ctx.ask.mock.calls.every(([question]) => question.id === "review-ci-fix")).toBe(true);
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

  await expect(runCi(ctx)).rejects.toThrow();
  expect(ctx.report).toMatchObject({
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

  await expect(runCi(ctx)).rejects.toThrow();
  expect(ctx.report).toMatchObject({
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
  attempt: 2,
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
    fs: {
      read: async (path) =>
        path === "CHANGELOG.md"
          ? "## [0.16.0] - 2026-01-01\nRelease notes"
          : `{"version":"${publishVersion}"}`,
      exists: async () => true,
    },
    shell: vi.fn(async (command, args, options) => {
      if (
        command === "node" ||
        command === "vp" ||
        command === "git" ||
        args[0] === "release" ||
        args[1] === "rerun"
      )
        return ok();
      if (command === "gh" && args[1] === "list" && !args.includes("publish.yml"))
        return ok(JSON.stringify(success));
      if (args.includes("--log-failed")) return ok("ERR_PNPM_AUTH_TOKEN_EXCHANGE 404");
      if (command === "npm") return npm?.(args, options) ?? ok(`${publishVersion}\n`);
      if (options.id === "resume-run") return ok(JSON.stringify([{ ...listed[0], attempt: 1 }]));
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
    ask: vi.fn(async () => "approve"),
    dag: async (nodes) => {
      const results = {};
      for (const [id, node] of Object.entries(nodes)) {
        results[id] = await node.run(results, ctx);
      }
      return results;
    },
    step: async (id, run) => {
      const value = await run();
      if (id === "release-report") ctx.report = value;
      return value;
    },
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

const failedPublish = { ...publishRun, conclusion: "failure" };
const missing = { code: 1, stdout: "", stderr: "404 Not Found" };
const calls = (ctx, command) =>
  ctx.shell.mock.calls.filter(([cmd]) => cmd === command).map(([, args]) => args);

test("failed publish retains the diagnostic and checks all packages before failing the run", async () => {
  const ctx = publishContext({
    listed: [failedPublish],
    viewed: failedPublish,
    npm: (args) => (args[1].includes("plugin-api") ? missing : ok(publishVersion)),
  });
  await expect(runNpm(ctx)).rejects.toThrow("ERR_PNPM_AUTH_TOKEN_EXCHANGE");
  expect(ctx.report).toMatchObject({
    status: "incomplete",
    npm: {
      published: false,
      runUrl: publishRun.url,
      issue: expect.stringContaining("completed/failure"),
    },
  });
  expect(ctx.report.npm.packages.map((pkg) => pkg.published)).toEqual([true, true, true, false]);
  expect(calls(ctx, "gh")).toContainEqual(["run", "view", "477", "--log-failed"]);
});

test("release waits for registry visibility after successful Actions", async () => {
  const ctx = publishContext({ npm: () => missing });
  await expect(runNpm(ctx)).rejects.toThrow("npm не подтвердил публикацию");
  expect(calls(ctx, "node")).toHaveLength(11);
});

test("failed distribution recheck blocks both npm and Hub", async () => {
  const ctx = publishContext();
  const run = ctx.shell;
  ctx.shell = vi.fn((cmd, args, opts) =>
    cmd === "vp" ? { code: 2, stderr: "SIGSEGV", stdout: "" } : run(cmd, args, opts),
  );
  ctx.ask.mockResolvedValue("retry");
  await expect(release.run(ctx, release.input.parse({ steps: ["npm", "hub"] }))).rejects.toThrow(
    "Сборка дистрибутива",
  );
  expect(calls(ctx, "vp")).toHaveLength(2);
  expect(calls(ctx, "git")).toEqual([]);
  expect(calls(ctx, "bash")).toEqual([]);
  expect(ctx.agent).not.toHaveBeenCalled();
});

test("continued agent files already in HEAD do not cause an empty commit", async () => {
  const ctx = workflowContext(() =>
    ok(JSON.stringify(success.map((run) => ({ ...run, conclusion: "failure" })))),
  );
  ctx.agent.mockResolvedValue({ files: ["old.ts"], jobId: "fix-ci", diff: "", result: "" });
  await expect(runCi(ctx)).rejects.toThrow();
  expect(ctx.report).toMatchObject({
    ciSummary: { iterations: 1, issue: expect.stringContaining("Check") },
  });
  expect(calls(ctx, "git").some((args) => args[0] === "add")).toBe(false);
});

test("CI exceptions preserve the actual iteration and gate result", async () => {
  const ctx = workflowContext(() =>
    ok(JSON.stringify(success.map((run) => ({ ...run, conclusion: "failure" })))),
  );
  ctx.loop = async ({ run, initial }) => run(initial, ctx, 2);
  ctx.agent.mockRejectedValue(new Error("provider offline"));
  await expect(runCi(ctx)).rejects.toThrow();
  expect(ctx.report).toMatchObject({
    ciSummary: { iterations: 2, gateCode: 0, issue: "provider offline" },
  });
});

test("resume only retries failed publication and reconciles the registry", async () => {
  let first = true;
  const ctx = publishContext({
    listed: [failedPublish],
    npm: (args) => {
      if (first && args[1].includes("plugin-api")) {
        first = false;
        return missing;
      }
      return ok(publishVersion);
    },
  });
  ctx.git.run = async () => head + " refs/tags/v0.16.0";
  const shell = ctx.shell;
  ctx.shell = vi.fn((command, args, options) =>
    options.id === "npm-publish-run-1"
      ? ok(JSON.stringify([{ ...failedPublish, attempt: 1 }]))
      : shell(command, args, options),
  );
  expect(await release.run(ctx, release.input.parse({ resume: true }))).toMatchObject({
    status: "success",
    version: publishVersion,
  });
  expect(calls(ctx, "node")).toHaveLength(1);
  expect(calls(ctx, "gh")).toContainEqual(["run", "rerun", "477", "--failed"]);
  for (const cmd of ["git", "vp", "bash"]) expect(calls(ctx, cmd)).toEqual([]);
  expect(ctx.agent).not.toHaveBeenCalled();
});

test("absent Hub package prevents deployment", async () => {
  const ctx = publishContext({
    listed: [failedPublish],
    viewed: failedPublish,
    npm: () => missing,
  });
  await expect(release.run(ctx, release.input.parse({ steps: ["npm", "hub"] }))).rejects.toThrow(
    "Обновление Hub заблокировано",
  );
  expect(calls(ctx, "bash")).toEqual([]);
});

test("bump prepares all workspace versions and release notes without agent or push", async () => {
  const ctx = publishContext();
  const files = {
    "package.json": '{"version":"0.16.0"}',
    "packages/ide/package.json": '{"version":"0.16.0"}',
    "CHANGELOG.md": "# Changelog\n## Unreleased\n\n- Feature\n\n## [0.16.0] - yesterday",
  };
  ctx.fs = {
    list: async () => ["ide"],
    exists: async (path) => path in files,
    read: async (path) => files[path],
    write: async (path, value) => {
      files[path] = value;
    },
  };
  expect(await release.run(ctx, release.input.parse({ steps: ["version"] }))).toMatchObject({
    version: "0.17.0",
  });
  expect(files["CHANGELOG.md"]).toContain("## [0.17.0] - ");
  expect(files["packages/ide/package.json"]).toContain("0.17.0");
  expect(ctx.agent).not.toHaveBeenCalled();
  expect(calls(ctx, "git")).toEqual([]);
});

test("a failed check on the actual release SHA blocks tag and GitHub release", async () => {
  const ctx = publishContext();
  const shell = ctx.shell;
  ctx.shell = vi.fn((command, args, options) =>
    options.id === "release-ci-0"
      ? ok(JSON.stringify(success.map((run) => ({ ...run, conclusion: "failure" }))))
      : shell(command, args, options),
  );
  await expect(runNpm(ctx)).rejects.toThrow("CI релизного коммита");
  expect(ctx.report.ci).toEqual({ head, green: false });
  expect(calls(ctx, "git").some((args) => args[0] === "tag")).toBe(false);
  expect(calls(ctx, "gh").some((args) => args[0] === "release")).toBe(false);
});

test("resume skips all mutations when npm already exposes the complete version", async () => {
  const ctx = publishContext();
  expect(await release.run(ctx, release.input.parse({ resume: true }))).toMatchObject({
    npm: { published: true },
  });
  expect(ctx.ask).not.toHaveBeenCalled();
  expect(calls(ctx, "gh").some((args) => args[1] === "rerun")).toBe(false);
  expect(calls(ctx, "git")).toEqual([]);
});

test("rejecting a CI fix leaves the index and branch alone", async () => {
  const ctx = workflowContext(() =>
    ok(JSON.stringify(success.map((run) => ({ ...run, conclusion: "failure" })))),
  );
  ctx.ask.mockResolvedValue("stop");
  await expect(runCi(ctx)).rejects.toThrow("не одобрено");
  expect(calls(ctx, "git").every((args) => args[0] === "ls-remote")).toBe(true);
});

test("release waits for the new commit before tagging and deploys only after npm", async () => {
  const ctx = publishContext({ npm: () => ok("0.17.0") });
  const files = {
    "package.json": '{"version":"0.16.0"}',
    "CHANGELOG.md": "## Unreleased\n- New feature",
  };
  const dirty = new Set();
  let sha = head;
  ctx.fs = {
    list: async () => [],
    read: async (path) => files[path],
    write: async (path, value) => {
      dirty.add(path);
      files[path] = value;
    },
    exists: async () => true,
  };
  ctx.git.status = async () => Array.from(dirty, (path) => ({ path }));
  ctx.git.log = async () => [{ hash: sha, subject: "release" }];
  ctx.git.run = async () => JSON.stringify(files);
  const shell = ctx.shell;
  ctx.shell = vi.fn((cmd, args, options) => {
    if (options.id === "release-commit") {
      dirty.clear();
      sha = fixedHead;
    }
    if (options.id === "release-ci-0")
      return ok(JSON.stringify(success.map((run) => ({ ...run, headSha: sha }))));
    if (cmd === "bash") return ok("==> Hub обновлён: 0.17.0");
    return shell(cmd, args, options);
  });
  const output = await release.run(ctx, release.input.parse({ steps: ["version", "npm", "hub"] }));
  expect(output).toMatchObject({
    status: "success",
    ci: { head: fixedHead, green: true },
    hub: { updated: true },
  });
  expect(calls(ctx, "git")).toContainEqual(["tag", "-a", "v0.17.0", fixedHead, "-m", "v0.17.0"]);
  const ids = ctx.shell.mock.calls.map(([, , options]) => options.id);
  expect(ids.indexOf("release-tag")).toBeGreaterThan(ids.indexOf("release-ci-0"));
  expect(ids.indexOf("update-hub")).toBeGreaterThan(ids.indexOf("npm-registry-1-plugin-api"));
  expect(ctx.agent).not.toHaveBeenCalled();
});
