import { defineWorkflow, z, type WorkflowContext } from "@ai-projector/workflow-api";

const STEP_CI = "1) Добиться зелёных пайплайнов в GitHub";
const STEP_VERSION = "2) Обновить версии и перевести Changelog на новую версию";
const STEP_NPM = "3) Опубликовать версии в npm";
const STEP_HUB = "4) Обновить hub";

const DEFAULT_STEPS = [STEP_CI, STEP_VERSION, STEP_NPM, STEP_HUB];
const BUMPS = ["патч", "минор"] as const;
const CI_WORKFLOWS = ["Check", "Windows", "macOS"];
const NPM_PACKAGES = [
  { key: "ide", name: "@ai-projector/ide", directory: "packages/ide" },
  { key: "native", name: "@ai-projector/native", directory: "packages/native" },
  { key: "hub", name: "@ai-projector/hub", directory: "packages/hub" },
  { key: "plugin-api", name: "@ai-projector/plugin-api", directory: "packages/plugin-api" },
];
const ciRunsSchema = z.array(
  z.object({
    databaseId: z.number(),
    workflowName: z.string(),
    headSha: z.string(),
    headBranch: z.string(),
    status: z.string(),
    conclusion: z.string(),
    displayTitle: z.string(),
    url: z.string(),
  }),
);
const publishRunSchema = z.object({
  attempt: z.number(),
  databaseId: z.number(),
  status: z.string(),
  conclusion: z.string(),
  url: z.string(),
});
const inputSchema = z.object({
  steps: z.array(z.string()).default(DEFAULT_STEPS).meta({ title: "Этапы релиза" }),
  resume: z.boolean().default(false).meta({
    title: "Завершить публикацию текущей версии без повышения версии и повторного деплоя",
  }),
  bump: z.enum(BUMPS).default("минор").meta({ title: "Обновление версии" }),
  role: z.string().default("").meta({ title: "Роль агента", "x-projector-options": "chat-role" }),
  router: z.string().default("").meta({ title: "Маршрутизатор", "x-projector-options": "router" }),
  comment: z.string().default("").meta({
    title: "Комментарий к релизу",
    description: "Что важно учесть в этом релизе",
    "x-projector-control": "textarea",
  }),
  maxCiIterations: z
    .number()
    .int()
    .min(1)
    .max(5)
    .default(3)
    .meta({ title: "Максимум попыток исправить CI" }),
});
const defaults = inputSchema.parse({});

interface CiLoopState {
  verifiedHead?: string;
  fixJobId: string | undefined;
}

interface CiLoopValue {
  green: boolean;
  gateCode: number;
  failedRuns: number;
  issue?: string;
  fixHead?: string;
}

function bumpSemver(version: string, bump: "патч" | "минор"): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) throw new Error(`Не удалось разобрать текущую версию: "${version}"`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  return bump === "минор" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

function hasStep(steps: readonly string[], prefix: string, slug: string): boolean {
  return steps.some((item) => item === slug || item.startsWith(prefix));
}

function tail(text: string, maxChars = 4000): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `…\n${trimmed.slice(-maxChars)}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function pause(ctx: WorkflowContext, id: string, timeoutMs: number) {
  await ctx.shell("node", ["-e", `setTimeout(() => {}, ${timeoutMs})`], {
    id,
    label: "Ожидание обновления публикации",
    timeoutMs: timeoutMs + 5000,
  });
}

async function watchPublication(
  ctx: WorkflowContext,
  version: string,
  head: string,
  previous?: z.infer<typeof publishRunSchema>,
) {
  const tag = `v${version}`;
  let run: z.infer<typeof publishRunSchema> | undefined;

  for (let attempt = 1; attempt <= 12 && !run; attempt += 1) {
    const listed = await ctx.shell(
      "gh",
      [
        "run",
        "list",
        "--workflow",
        "publish.yml",
        "--event",
        "release",
        "--branch",
        tag,
        "--commit",
        head,
        "--limit",
        "1",
        "--json",
        "databaseId,status,conclusion,url,attempt",
      ],
      {
        id: `npm-publish-run-${attempt}`,
        label: `Поиск publish.yml для ${tag}`,
        allowFailure: true,
        timeoutMs: 30_000,
      },
    );
    if (listed.code !== 0) {
      throw new Error(
        `Не удалось найти publish.yml для ${tag}: ${tail(listed.stderr || listed.stdout, 600)}`,
      );
    }
    try {
      run = z.array(publishRunSchema).parse(JSON.parse(listed.stdout))[0];
      if (previous && (run?.databaseId !== previous.databaseId || run.attempt <= previous.attempt))
        run = undefined;
    } catch {
      throw new Error(`Не удалось разобрать список запусков publish.yml для ${tag}`);
    }
    if (!run && attempt < 12) await pause(ctx, `npm-publish-run-delay-${attempt}`, 5000);
  }
  if (!run) {
    throw new Error(`GitHub Release ${tag} создан, но запуск publish.yml не появился за 60 секунд`);
  }

  let watchError = "";
  if (run.status !== "completed") {
    const watched = await ctx.shell(
      "gh",
      ["run", "watch", String(run.databaseId), "--compact", "--exit-status"],
      {
        id: `npm-publish-watch-${run.databaseId}`,
        label: `Ожидание publish.yml для ${tag}`,
        allowFailure: true,
        timeoutMs: 35 * 60_000,
      },
    );
    if (watched.code !== 0) watchError = tail(watched.stderr || watched.stdout, 600);
  }

  const viewed = await ctx.shell(
    "gh",
    ["run", "view", String(run.databaseId), "--json", "databaseId,status,conclusion,url,attempt"],
    {
      id: `npm-publish-status-${run.databaseId}`,
      label: `Результат publish.yml для ${tag}`,
      allowFailure: true,
      timeoutMs: 30_000,
    },
  );
  if (viewed.code !== 0) {
    throw new Error(
      `Не удалось получить результат publish.yml: ${tail(viewed.stderr || viewed.stdout, 600)}`,
    );
  }
  try {
    run = publishRunSchema.parse(JSON.parse(viewed.stdout));
  } catch {
    throw new Error("Не удалось разобрать результат publish.yml");
  }
  if (run.status === "completed" && run.conclusion === "success") return { runUrl: run.url };
  const logs = await ctx.shell("gh", ["run", "view", String(run.databaseId), "--log-failed"], {
    id: "npm-failed-log",
    allowFailure: true,
    timeoutMs: 30000,
  });
  const detail = logs.stdout
    .split("\n")
    .filter((line) => /ERR_PNPM|Failed to publish|previously staged|E40[1349]/i.test(line))
    .join("\n");
  return {
    runUrl: run.url,
    issue: `publish.yml для ${tag}: ${run.status}/${run.conclusion} ${run.url}\n${tail(detail || logs.stderr || watchError, 1000)}`,
  };
}

async function registry(ctx: WorkflowContext, version: string, id: string) {
  return Promise.all(
    NPM_PACKAGES.map(async (pkg) => {
      const result = await ctx.shell(
        "npm",
        ["view", `${pkg.name}@${version}`, "version", "--registry=https://registry.npmjs.org/"],
        { id: `${id}-${pkg.key}`, cwd: pkg.directory, allowFailure: true, timeoutMs: 30000 },
      );
      const published = result.code === 0 && result.stdout.trim() === version;
      return {
        name: pkg.name,
        published,
        issue: published ? undefined : tail(result.stderr || result.stdout, 300),
      };
    }),
  );
}

async function verifyNpmPublication(
  ctx: WorkflowContext,
  version: string,
  head: string,
  previous?: z.infer<typeof publishRunSchema>,
) {
  const action = await watchPublication(ctx, version, head, previous).catch((error) => ({
    issue: errorMessage(error),
    runUrl: undefined,
  }));
  for (let attempt = 1; ; attempt++) {
    const packages = await registry(ctx, version, `npm-registry-${attempt}`);
    const missing = packages.filter((pkg) => !pkg.published);
    if (action.issue || !missing.length || attempt === 12) {
      const issue = [
        action.issue,
        missing.length
          ? `npm не подтвердил публикацию: ${missing.map((pkg) => pkg.name).join(", ")}`
          : undefined,
      ]
        .filter(Boolean)
        .join("\n");
      return { packages, runUrl: action.runUrl, published: !issue, issue: issue || undefined };
    }
    await pause(ctx, `npm-delay-${attempt}`, 5000);
  }
}

async function pushHeadForCi(
  ctx: WorkflowContext,
  branch: string,
  head: string,
  id: string,
): Promise<void> {
  if (branch === "HEAD") throw new Error("Нельзя отправить исправление CI из detached HEAD");
  const remote = await ctx.shell("git", ["ls-remote", "origin", `refs/heads/${branch}`], {
    id: `${id}-remote`,
    label: `Проверка ${branch} в origin`,
    allowFailure: true,
    timeoutMs: 30_000,
  });
  if (remote.code !== 0) {
    throw new Error(
      `Не удалось проверить ${branch} в origin: ${tail(remote.stderr || remote.stdout, 600)}`,
    );
  }
  const remoteHead = remote.stdout.trim().split(/\s+/)[0] ?? "";
  if (remoteHead === head) return;

  if (id.startsWith("ci-head-"))
    await approve(ctx, id + "-approve", `Отправить ${head} в origin/${branch} для проверки CI?`);
  const pushed = await ctx.shell("git", ["push", "origin", `${head}:refs/heads/${branch}`], {
    id: `${id}-push`,
    label: `Push ${head.slice(0, 8)} для GitHub Actions`,
    allowFailure: true,
    timeoutMs: 120_000,
  });
  if (pushed.code !== 0) {
    throw new Error(
      `Не удалось отправить коммит для GitHub Actions: ${tail(pushed.stderr || pushed.stdout, 600)}`,
    );
  }
}

async function commitAndPushCiFix(
  ctx: WorkflowContext,
  branch: string,
  previousHead: string | undefined,
  files: readonly string[],
  iteration: number,
): Promise<string> {
  if (branch === "HEAD") throw new Error("Нельзя отправить исправление CI из detached HEAD");
  const paths = [...new Set(files)];
  if (paths.length === 0) {
    throw new Error("Агент завершил исправление CI без изменённых файлов: создавать коммит нечего");
  }

  const review = await ctx.ask({
    id: "review-ci-fix",
    label: "Проверка исправления CI",
    prompt: `Проверьте diff перед коммитом и push. Изменённые файлы: ${paths.join(", ")}
${await ctx.git.diff({ maxChars: 4000 })}`,
    options: [
      { id: "stop", label: "Остановить" },
      { id: "approve", label: "Разрешить коммит и push" },
    ],
  });
  if (review !== "approve") throw new Error("Исправление CI не одобрено");
  await assertTree(ctx, branch, previousHead, paths);
  const added = await ctx.shell("git", ["add", "--", ...paths], {
    id: `ci-fix-add-${iteration}`,
    label: `Подготовка исправления CI #${iteration}`,
    allowFailure: true,
    timeoutMs: 30_000,
  });
  if (added.code !== 0) {
    throw new Error(
      `Не удалось подготовить исправление CI: ${tail(added.stderr || added.stdout, 600)}`,
    );
  }

  const staged = await ctx.shell("git", ["diff", "--cached", "--quiet", "--", ...paths], {
    id: `ci-fix-staged-${iteration}`,
    label: `Проверка изменений CI #${iteration}`,
    allowFailure: true,
    timeoutMs: 30_000,
  });
  if (staged.code === 0) {
    throw new Error("Изменения агента не отличаются от HEAD: исправление CI не создано");
  }
  if (staged.code !== 1) {
    throw new Error(
      `Не удалось проверить изменения CI: ${tail(staged.stderr || staged.stdout, 600)}`,
    );
  }

  let committed: { code: number; stdout: string; stderr: string } | undefined;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    committed = await ctx.shell(
      "git",
      ["commit", "--only", "-m", "fix(ci): исправить пайплайны перед релизом", "--", ...paths],
      {
        id: `ci-fix-commit-${iteration}-attempt-${attempt}`,
        label: `Коммит исправления CI #${iteration}, попытка ${attempt}`,
        allowFailure: true,
        timeoutMs: 120_000,
      },
    );
    if (committed.code !== 139) break;
  }
  if (!committed || committed.code !== 0) {
    throw new Error(
      `Не удалось создать коммит исправления CI: ${tail(committed?.stderr || committed?.stdout || "", 600)}`,
    );
  }

  const [commit] = await ctx.git.log({ limit: 1 });
  if (!commit || commit.hash === previousHead) {
    throw new Error("После исправления CI HEAD не изменился: новый коммит не создан");
  }
  await pushHeadForCi(ctx, branch, commit.hash, `ci-fix-${iteration}`);
  return commit.hash;
}

async function readCi(ctx: WorkflowContext, branch: string, head: string | undefined, id: string) {
  if (!head || branch === "HEAD") {
    return { available: false as const, error: "Не удалось определить ветку или SHA коммита" };
  }
  const result = await ctx.shell(
    "gh",
    [
      "run",
      "list",
      "--branch",
      branch,
      "--commit",
      head,
      "--json",
      "databaseId,workflowName,headSha,headBranch,status,conclusion,displayTitle,url",
    ],
    { id, label: `GitHub Actions для ${head.slice(0, 8)}`, allowFailure: true, timeoutMs: 30_000 },
  );
  if (result.code !== 0) {
    return {
      available: false as const,
      error: `Не удалось получить GitHub Actions: ${tail(result.stderr || result.stdout, 600)}`,
    };
  }
  try {
    const runs = ciRunsSchema.parse(JSON.parse(result.stdout));
    const matching = runs.filter((run) => run.headSha === head && run.headBranch === branch);
    const latest = CI_WORKFLOWS.flatMap(
      (name) => matching.find((run) => run.workflowName === name) ?? [],
    );
    return {
      available: true as const,
      missing: CI_WORKFLOWS.filter((name) => !latest.some((run) => run.workflowName === name)),
      pending: latest.filter((run) => run.status !== "completed"),
      failed: latest.filter((run) => run.status === "completed" && run.conclusion !== "success"),
    };
  } catch {
    return { available: false as const, error: "Не удалось разобрать вывод gh run list" };
  }
}

export default defineWorkflow({
  id: "project/release-projector",
  title: "Публикация версии Projector",
  description:
    "Пошаговый релиз Projector: проверка CI для текущего коммита и локальный gate, обновление версий и CHANGELOG.md, подтверждение и OIDC-публикация в npm, обновление Hub.",
  input: inputSchema.default(defaults),
  async run(ctx, input) {
    const runCi = !input.resume && hasStep(input.steps, "1)", "ci");
    const runVersion = !input.resume && hasStep(input.steps, "2)", "version");
    const runNpm = input.resume || hasStep(input.steps, "3)", "npm");
    const runHub = !input.resume && hasStep(input.steps, "4)", "hub");
    const commentBlock = input.comment.trim()
      ? `\n\nКомментарий пользователя к релизу:\n${input.comment.trim()}`
      : "";

    // 0. Состояние Git и проверок для текущего коммита
    const preflight = await ctx.dag({
      gitState: {
        label: "Состояние Git и версий",
        run: async () => {
          const [branch, status, log, pkgRaw] = await Promise.all([
            ctx.git.branch(),
            ctx.git.status(),
            ctx.git.log({ limit: 15 }),
            ctx.fs.read("package.json"),
          ]);
          const pkg = JSON.parse(pkgRaw) as { version?: string };
          const currentVersion = pkg.version;
          if (!currentVersion || !/^\d+\.\d+\.\d+$/.test(currentVersion))
            throw new Error("Ожидается стабильная версия x.y.z в package.json");
          const nextVersion = runVersion ? bumpSemver(currentVersion, input.bump) : currentVersion;
          return {
            branch: branch ?? "HEAD",
            head: log[0]?.hash,
            dirtyFiles: status.map((s) => `${s.index}${s.worktree} ${s.path}`.trim()),
            recentCommits: log.map((c) => `${c.hash.slice(0, 7)} ${c.subject}`),
            currentVersion,
            nextVersion,
          };
        },
      },

      ghCi: {
        label: "Статус GitHub Actions",
        after: ["gitState"],
        run: ({ gitState }, nodeCtx) =>
          readCi(nodeCtx, gitState.branch, gitState.head, "gh-preflight"),
      },

      plan: {
        label: "План релиза",
        after: ["gitState", "ghCi"],
        run: ({ gitState, ghCi }) => ({
          branch: gitState.branch,
          currentVersion: gitState.currentVersion,
          targetVersion: gitState.nextVersion,
          dirtyCount: gitState.dirtyFiles.length,
          ghAvailable: ghCi.available,
          selected: { ci: runCi, version: runVersion, npm: runNpm, hub: runHub },
        }),
      },
    });

    const { currentVersion, nextVersion } = preflight.gitState;
    let lastAnchor = "plan";
    const manualSteps: string[] = [];

    // 1. Пайплайны: цикл проверки `vp run check` + упавших джобов CI с продолжением сессии агента
    let ciSummary: {
      green: boolean;
      iterations: number;
      gateCode: number;
      skipped?: boolean;
      issue?: string;
    } = {
      green: true,
      iterations: 0,
      gateCode: 0,
      skipped: true,
    };

    if (runNpm && !input.resume && preflight.gitState.branch !== "master")
      throw new Error("Релиз требует master для проверки CI");
    if (!input.resume && preflight.gitState.dirtyFiles.length)
      throw new Error(
        "Перед релизом сохраните изменения в Git: " + preflight.gitState.dirtyFiles.join(", "),
      );
    if (runCi) {
      let attempted = 0;
      let lastGateCode: number | undefined;
      let ciLoop: { value?: CiLoopValue; iterations: number; exhausted: boolean } | undefined;
      try {
        ciLoop = await ctx.loop<CiLoopState, CiLoopValue>({
          id: "ci-green-loop",
          label: `Доведение пайплайнов до зелёного (до ${input.maxCiIterations})`,
          maxIterations: input.maxCiIterations,
          after: [lastAnchor],
          initial: { fixJobId: undefined },
          async run(state, iterCtx, iteration) {
            attempted = iteration;
            const gate =
              state.verifiedHead &&
              (await iterCtx.git.log({ limit: 1 }))[0]?.hash === state.verifiedHead &&
              !(await iterCtx.git.status()).length
                ? { code: 0, stdout: "", stderr: "" }
                : await iterCtx.shell("vp", ["run", "check"], {
                    id: "check-gate",
                    label: "Полный gate (vp run check)",
                    allowFailure: true,
                    timeoutMs: 15 * 60_000,
                  });

            lastGateCode = gate.code;
            const branch = preflight.gitState.branch;
            const [commit] = await iterCtx.git.log({ limit: 1 });
            const head = commit?.hash;
            if (gate.code === 0 && head && head !== state.verifiedHead) {
              await pushHeadForCi(iterCtx, branch, head, `ci-head-${iteration}`);
            }
            let ci = await readCi(iterCtx, branch, head, "gh-runs");
            if (gate.code === 0 && ci.available && !ci.failed.length) {
              for (
                let attempt = 1;
                attempt <= 12 && ci.available && ci.missing.length > 0;
                attempt += 1
              ) {
                await pause(iterCtx, `gh-runs-delay-${attempt}`, 5000);
                ci = await readCi(iterCtx, branch, head, `gh-runs-appear-${attempt}`);
                if (!ci.available || ci.failed.length > 0) break;
              }
            }
            if (gate.code === 0 && ci.available && !ci.failed.length && ci.pending.length) {
              await Promise.all(
                ci.pending.map((run) =>
                  iterCtx.shell("gh", ["run", "watch", String(run.databaseId), "--compact"], {
                    id: `gh-watch-${run.databaseId}`,
                    label: `Ожидание ${run.workflowName}`,
                    allowFailure: true,
                    timeoutMs: 15 * 60_000,
                  }),
                ),
              );
              ci = await readCi(iterCtx, branch, head, "gh-runs-after-watch");
            }

            const failedRuns = ci.available ? ci.failed : [];
            if (gate.code === 0 && failedRuns.length === 0) {
              const missing = ci.available
                ? [...ci.missing, ...ci.pending.map((run) => run.workflowName)]
                : [];
              const issue = ci.available
                ? missing.length
                  ? `Ожидаются результаты для ${branch}@${head?.slice(0, 8)}: ${missing.join(", ")}`
                  : undefined
                : ci.error;
              return {
                done: true,
                value: { green: !issue, gateCode: 0, failedRuns: 0, issue },
              };
            }

            const fix = await iterCtx.agent({
              id: "fix-ci",
              label: "Починка пайплайнов (агент)",
              role: input.role || undefined,
              router: input.router || undefined,
              continueJobId: state.fixJobId,
              retry: { attempts: 2, delayMs: 2000, on: ["transport_error", "provider_error"] },
              task:
                `Итерация #${iteration} подготовки релиза Projector (${currentVersion} → ${nextVersion}).\n` +
                `Диагностируй сбой. Исправляй только воспроизводимый дефект. Не добавляй retry, skip и не ослабляй проверки. При сбое среды или нестабильном тесте оставь код без изменений и опиши свидетельства. Запускай только точечные проверки, полный gate выполняет сценарий.\n` +
                `- Локальный \`vp run check\` завершился с кодом ${gate.code}.\n` +
                (gate.code !== 0
                  ? `Хвост вывода:\n\`\`\`\n${tail(gate.stderr || gate.stdout, 3500)}\n\`\`\`\n`
                  : "") +
                (failedRuns.length
                  ? `- Упавшие GitHub Actions для ${branch}@${head?.slice(0, 8)}:\n${JSON.stringify(failedRuns, null, 2)}\nПосмотри логи через \`gh run view <id> --log-failed\`, воспроизведи точечно и исправь.\n`
                  : "") +
                `- Форматирование делай только через \`vp fmt\`. Перед завершением хода убедись, что исправление воспроизведено и проверено.\n` +
                `Не коммить и не пушь: оркестратор сам создаст коммит только из изменённых тобой файлов и отправит его в origin/${branch}.${commentBlock}`,
            });
            // Continued jobs may include files from earlier turns, already committed.
            const changed = (await iterCtx.git.status()).map((entry) => entry.path);
            if (
              changed.some((path) => !fix.files.includes(path)) ||
              (await iterCtx.git.log({ limit: 1 }))[0]?.hash !== head
            )
              throw new Error(
                "Во время исправления CI появились посторонние изменения или сменился HEAD",
              );
            if (changed.length === 0) {
              const verifiedGate =
                gate.code === 0
                  ? gate
                  : await iterCtx.shell("vp", ["run", "check"], {
                      id: "check-gate-after-agent",
                      label: "Повторный gate после работы агента",
                      allowFailure: true,
                      timeoutMs: 15 * 60_000,
                    });
              lastGateCode = verifiedGate.code;
              const verifiedCi = await readCi(iterCtx, branch, head, "gh-runs-after-agent");
              const issue =
                verifiedGate.code !== 0
                  ? `Локальный gate после работы агента завершился с кодом ${verifiedGate.code}`
                  : !verifiedCi.available
                    ? verifiedCi.error
                    : verifiedCi.failed.length
                      ? `GitHub Actions после работы агента всё ещё содержат ошибки: ${verifiedCi.failed.map((run) => run.workflowName).join(", ")}`
                      : [
                            ...verifiedCi.missing,
                            ...verifiedCi.pending.map((run) => run.workflowName),
                          ].length
                        ? `Ожидаются результаты для ${branch}@${head?.slice(0, 8)}: ${[...verifiedCi.missing, ...verifiedCi.pending.map((run) => run.workflowName)].join(", ")}`
                        : undefined;
              return {
                done: !issue,
                value: {
                  green: !issue,
                  gateCode: verifiedGate.code,
                  failedRuns: verifiedCi.available ? verifiedCi.failed.length : 0,
                  issue,
                },
                next: { fixJobId: fix.jobId },
              };
            }

            const verified = await iterCtx.shell("vp", ["run", "check"], {
              id: "verify-ci-fix",
              timeoutMs: 20 * 60_000,
              allowFailure: true,
            });
            lastGateCode = verified.code;
            if (verified.code !== 0)
              throw new Error("Исправление CI не прошло локальный gate, push отменён");
            const fixHead = await commitAndPushCiFix(iterCtx, branch, head, changed, iteration);

            return {
              done: false,
              value: {
                green: false,
                gateCode: gate.code,
                failedRuns: failedRuns.length,
                fixHead,
                issue: undefined,
              },
              next: { fixJobId: fix.jobId, verifiedHead: fixHead },
            };
          },
        });
      } catch (error) {
        ciSummary = {
          green: false,
          iterations: attempted,
          gateCode: lastGateCode ?? 1,
          issue: errorMessage(error),
        };
      }

      lastAnchor = "ci-green-loop";
      if (ciLoop) {
        ciSummary = {
          green: !ciLoop.exhausted && ciLoop.value?.green === true,
          iterations: ciLoop.iterations,
          gateCode: ciLoop.value?.gateCode ?? 1,
          issue: ciLoop.value?.issue,
        };
      }

      if (!ciSummary.green) {
        const issue = ciSummary.issue;
        const waitingForCi = issue?.startsWith("Ожидаются результаты");
        const decision = await ctx.ask({
          id: "ci-still-red",
          label: "Проверка CI требует решения",
          after: [lastAnchor],
          prompt: waitingForCi
            ? `${issue} Запуски не появились после минуты ожидания. Продолжить без подтверждения CI или остановить релиз?`
            : `${issue ?? `За ${ciSummary.iterations} итераций не удалось полностью довести пайплайны/gate до зелёного.`} Продолжить релиз или остановиться?`,
          options: [
            { id: "stop", label: "Остановить релиз" },
            {
              id: "continue",
              label: waitingForCi ? "Продолжить без результатов CI" : "Продолжить несмотря на сбой",
            },
          ],
        });
        lastAnchor = "ci-still-red";
        if (decision !== "continue") {
          await ctx.step(
            "release-report",
            () => ({
              status: "stopped-at-ci",
              currentVersion,
              nextVersion,
              ciSummary,
              manualSteps: [
                "Довести GitHub Actions и `vp run check` до зелёного и повторить релиз.",
              ],
            }),
            { label: "Остановлено на проверке CI" },
          );
          throw new Error(ciSummary.issue ?? "Релиз остановлен на проверке CI");
        }
      }
    }

    const version = nextVersion;
    const tag = `v${version}`;
    const { branch } = preflight.gitState;
    let releaseHead = (await ctx.git.log({ limit: 1 }))[0]?.hash;
    const versionStep = { version, updated: false };
    let releaseCi: { head: string; green: boolean } | undefined;
    let npm: Partial<Awaited<ReturnType<typeof verifyNpmPublication>>> = { published: false };
    let hub = { updated: false };
    let failure = "";
    try {
      let releaseFiles: string[] = [];
      if (runVersion) {
        await assertTree(ctx, branch, releaseHead, []);
        releaseFiles = await ctx.step(
          "bump-version-changelog",
          () => prepareVersion(ctx, currentVersion, version),
          { label: `Версия ${version} и CHANGELOG.md`, after: [lastAnchor] },
        );
        versionStep.updated = true;
      }
      if (runVersion || (runNpm && !input.resume)) {
        const build = (id: string) =>
          ctx.shell("vp", ["run", "build:distribution"], {
            id,
            timeoutMs: 15 * 60_000,
            allowFailure: true,
          });
        const dist = await build("verify-distribution");
        if (dist.code !== 0) {
          const retry = await ctx.ask({
            id: "retry-distribution",
            label: "Сбой сборки",
            prompt: `Сборка дистрибутива завершилась с кодом ${dist.code}.\n${tail(dist.stderr || dist.stdout, 1400)}\nПовторить без изменения кода?`,
            options: [
              { id: "stop", label: "Остановить" },
              { id: "retry", label: "Повторить сборку" },
            ],
          });
          if (retry !== "retry" || (await build("recheck-distribution")).code !== 0)
            throw new Error("Сборка дистрибутива не подтверждена");
        }
      }
      if (runNpm) {
        if (input.resume) {
          const before = await registry(ctx, version, "resume");
          npm = { packages: before, published: before.every((pkg) => pkg.published) };
          if (!npm.published) {
            const remote = await ctx.git.run([
              "ls-remote",
              "origin",
              `refs/tags/${tag}`,
              `refs/tags/${tag}^{}`,
            ]);
            const sha = remote.trim().split("\n").at(-1)?.split(/\s/)[0];
            if (!sha) throw new Error(`Тег ${tag} не найден в origin`);
            releaseHead = sha;
            const failed = await ctx.shell(
              "gh",
              [
                "run",
                "list",
                "--workflow",
                "publish.yml",
                "--event",
                "release",
                "--branch",
                tag,
                "--commit",
                sha,
                "--limit",
                "1",
                "--json",
                "databaseId,status,conclusion,url,attempt",
              ],
              { id: "resume-run" },
            );
            const run = z.array(publishRunSchema).parse(JSON.parse(failed.stdout))[0];
            if (!run) throw new Error(`Для ${tag} не найден запуск publish.yml`);
            const retry = run.status === "completed" && run.conclusion === "failure";
            if (retry) {
              await approve(
                ctx,
                "resume-publish",
                `Повторить упавшие задания ${run.url} для ${tag}@${sha}? Не подтверждены: ${before
                  .filter((pkg) => !pkg.published)
                  .map((pkg) => pkg.name)
                  .join(", ")}`,
              );
              await ctx.shell("gh", ["run", "rerun", String(run.databaseId), "--failed"], {
                id: "rerun-publish",
              });
            }
            npm = await verifyNpmPublication(ctx, version, sha, retry ? run : undefined);
          }
        } else {
          await assertTree(ctx, branch, releaseHead, releaseFiles);
          const releaseDiff = async () =>
            releaseFiles.length ? ctx.git.run(["diff", "HEAD", "--", ...releaseFiles]) : "";
          const prepared = await releaseDiff();
          if (runVersion || !runCi || !ciSummary.green) {
            await ctx.shell("vp", ["run", "check"], { id: "release-gate", timeoutMs: 20 * 60_000 });
            await assertTree(ctx, branch, releaseHead, releaseFiles);
          }
          await approve(
            ctx,
            "confirm-release-push",
            `Отправить коммит версии ${version} в origin/${branch} для CI? Сборка прошла. ${ciSummary.issue ?? ""}\n${releaseFiles.join("\n")}`,
          );
          await assertTree(ctx, branch, releaseHead, releaseFiles);
          if (releaseFiles.length) {
            if ((await releaseDiff()) !== prepared)
              throw new Error("Содержимое релизных файлов изменилось во время проверки");
            await ctx.shell(
              "git",
              ["commit", "--only", "-m", `chore(release): ${tag}`, "--", ...releaseFiles],
              { id: "release-commit", timeoutMs: 120000 },
            );
            releaseHead = (await ctx.git.log({ limit: 1 }))[0]?.hash;
          }
          if (!releaseHead) throw new Error("Отсутствует SHA релиза");
          await assertTree(ctx, branch, releaseHead, []);
          await pushHeadForCi(ctx, branch, releaseHead, "release");
          releaseCi = { head: releaseHead, green: false };
          await requireReleaseCi(ctx, branch, releaseHead);
          releaseCi.green = true;
          const notes = releaseNotes(await ctx.fs.read("CHANGELOG.md"), version);
          await approve(
            ctx,
            "confirm-npm-release",
            `CI и сборка прошли. Создать тег и GitHub Release ${tag} на ${releaseHead} для публикации в npm через OIDC?\n${notes.slice(0, 1500)}`,
          );
          await assertTree(ctx, branch, releaseHead, []);
          await ctx.shell("git", ["tag", "-a", tag, releaseHead, "-m", tag], { id: "release-tag" });
          await ctx.shell("git", ["push", "origin", `refs/tags/${tag}`], { id: "push-tag" });
          await ctx.shell(
            "gh",
            ["release", "create", tag, "--verify-tag", "--title", tag, "--notes", notes],
            { id: "github-release" },
          );
          npm = await verifyNpmPublication(ctx, version, releaseHead);
        }
        if (!npm.published) manualSteps.push(npm.issue ?? "Публикация не подтверждена");
      }
      if (runHub) {
        if (
          runNpm &&
          !npm.packages?.some((pkg) => pkg.name === "@ai-projector/hub" && pkg.published)
        )
          throw new Error(
            "Обновление Hub заблокировано: версия Hub отсутствует в npm или не подтверждена",
          );
        const script = "artifacts/projector-hub/deploy.sh";
        if (!(await ctx.fs.exists(script)))
          throw new Error(`Для деплоя требуется локальный ${script}`);
        await approve(
          ctx,
          "confirm-hub",
          `${npm.issue ?? ""}\nРазвернуть Hub ${version} из текущего дерева через ${script} и проверить доступность?`,
        );
        await assertTree(ctx, branch, releaseHead, runNpm ? [] : releaseFiles);
        const deployed = await ctx.shell("bash", [script], {
          id: "update-hub",
          timeoutMs: 20 * 60_000,
        });
        if (
          !deployed.stdout
            .split("\n")
            .some((line) => line.trim().endsWith(`Hub обновлён: ${version}`))
        )
          throw new Error("Скрипт не подтвердил версию и доступность Hub");
        hub = { updated: true };
      }
    } catch (error) {
      failure = errorMessage(error);
      manualSteps.push(failure);
    }
    const incomplete =
      !!failure || (runNpm && !npm.published) || (runCi && !ciSummary.green && !runNpm);
    const report = await ctx.step(
      "release-report",
      () => ({
        status: incomplete ? "incomplete" : "success",
        previousVersion: currentVersion,
        version,
        branch,
        releaseHead,
        ci: releaseCi ?? ciSummary,
        preparationCi: ciSummary,
        versionStep,
        npm,
        hub,
        manualSteps,
      }),
      { label: incomplete ? "Релиз не завершён" : "Итоговый отчёт релиза" },
    );
    if (incomplete)
      throw new Error(manualSteps.join("\n") || ciSummary.issue || "CI не подтверждён");
    return report;
  },
});

async function approve(ctx: WorkflowContext, id: string, prompt: string) {
  const choice = await ctx.ask({
    id,
    label: "Подтверждение релиза",
    prompt,
    options: [
      { id: "stop", label: "Остановить" },
      { id: "approve", label: "Продолжить" },
    ],
  });
  if (choice !== "approve") throw new Error("Остановлено пользователем");
}

async function assertTree(
  ctx: WorkflowContext,
  branch: string,
  head: string | undefined,
  allowed: string[],
) {
  const status = await ctx.git.status();
  if (
    !head ||
    (await ctx.git.branch()) !== branch ||
    (await ctx.git.log({ limit: 1 }))[0]?.hash !== head ||
    status.length !== allowed.length ||
    status.some((entry) => !allowed.includes(entry.path))
  )
    throw new Error("Ветка, HEAD или состав изменений изменились во время релиза");
}

function releaseNotes(changelog: string, version: string) {
  const section = changelog
    .split(/^## /m)
    .slice(1)
    .find((part) => part.startsWith(`[${version}] `));
  const notes = section?.split("\n").slice(1).join("\n").trim();
  if (!notes) throw new Error(`Нет описания ${version} в CHANGELOG.md`);
  return notes;
}

async function prepareVersion(ctx: WorkflowContext, current: string, version: string) {
  const paths = ["package.json"];
  for (const folder of await ctx.fs.list("packages")) {
    const path = `packages/${folder}/package.json`;
    if (await ctx.fs.exists(path)) paths.push(path);
  }
  const changes = new Map<string, string>();
  for (const path of paths) {
    const raw = await ctx.fs.read(path);
    if (JSON.parse(raw).version !== current)
      throw new Error(`Версия ${path} отличается от ${current}`);
    const updated = raw.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${version}"`);
    if (JSON.parse(updated).version !== version) throw new Error(`Ошибка изменения ${path}`);
    changes.set(path, updated);
  }
  const changelog = await ctx.fs.read("CHANGELOG.md");
  if (!/^## Unreleased\s*$/m.test(changelog) || changelog.includes(`## [${version}]`))
    throw new Error("Проверьте секцию Unreleased в CHANGELOG.md");
  const updated = changelog.replace(
    /^## Unreleased[ \t]*$/m,
    `## [${version}] - ${new Date().toISOString().slice(0, 10)}`,
  );
  releaseNotes(updated, version);
  changes.set("CHANGELOG.md", updated);
  for (const [path, content] of changes) await ctx.fs.write(path, content);
  return [...changes.keys()];
}

async function requireReleaseCi(ctx: WorkflowContext, branch: string, head: string) {
  for (let n = 0; n <= 12; n++) {
    const ci = await readCi(ctx, branch, head, `release-ci-${n}`);
    if (!ci.available) throw new Error(ci.error);
    if (ci.failed.length)
      throw new Error(
        "CI релизного коммита не прошёл: " + ci.failed.map((run) => run.url).join(", "),
      );
    if (!ci.missing.length && !ci.pending.length) return;
    if (n === 12) break;
    if (ci.pending.length)
      await Promise.all(
        ci.pending.map((run) =>
          ctx.shell("gh", ["run", "watch", String(run.databaseId), "--compact"], {
            id: `release-watch-${n}-${run.databaseId}`,
            allowFailure: true,
            timeoutMs: 25 * 60_000,
          }),
        ),
      );
    else await pause(ctx, `release-ci-delay-${n}`, 5000);
  }
  throw new Error("CI релизного коммита не подтверждён");
}
