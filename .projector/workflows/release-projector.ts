import { defineWorkflow, z, type WorkflowContext } from "@ai-projector/workflow-api";

const STEP_CI = "1) Добиться зелёных пайплайнов в GitHub";
const STEP_VERSION = "2) Обновить версии и перевести Changelog на новую версию";
const STEP_NPM = "3) Опубликовать версии в npm";
const STEP_HUB = "4) Обновить hub";

const DEFAULT_STEPS = [STEP_CI, STEP_VERSION, STEP_NPM, STEP_HUB];
const BUMPS = ["патч", "минор"] as const;
const BACKENDS = ["claude-code", "codex", "opencode", "projector"] as const;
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
  databaseId: z.number(),
  status: z.string(),
  conclusion: z.string(),
  url: z.string(),
});
const inputSchema = z.object({
  steps: z.array(z.string()).default(DEFAULT_STEPS),
  bump: z.enum(BUMPS).default("минор"),
  backend: z.enum(BACKENDS).default("claude-code"),
  comment: z.string().default(""),
  maxCiIterations: z.number().int().min(1).max(5).default(3),
});
const defaults = inputSchema.parse({});

interface CiLoopState {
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

async function pause(ctx: WorkflowContext, id: string, timeoutMs: number) {
  await ctx.shell("node", ["-e", `setTimeout(() => {}, ${timeoutMs})`], {
    id,
    label: "Ожидание обновления публикации",
    timeoutMs: timeoutMs + 5000,
  });
}

async function verifyNpmPublication(ctx: WorkflowContext, version: string): Promise<string> {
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
        "--limit",
        "1",
        "--json",
        "databaseId,status,conclusion,url",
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
    ["run", "view", String(run.databaseId), "--json", "databaseId,status,conclusion,url"],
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
  if (run.status !== "completed" || run.conclusion !== "success") {
    throw new Error(
      `publish.yml для ${tag} завершился со статусом ${run.status}/${run.conclusion || "unknown"}: ${run.url}` +
        (watchError ? `\n${watchError}` : ""),
    );
  }

  let npmError = "";
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    const checks = await Promise.all(
      NPM_PACKAGES.map(async (pkg) => ({
        pkg,
        result: await ctx.shell("npm", ["view", `${pkg.name}@${version}`, "version"], {
          id: `npm-registry-${pkg.key}-${attempt}`,
          label: `Проверка ${pkg.name}@${version} в npm`,
          cwd: pkg.directory,
          allowFailure: true,
          timeoutMs: 30_000,
        }),
      })),
    );
    const failed = checks.filter(
      ({ result }) => result.code !== 0 || result.stdout.trim() !== version,
    );
    if (failed.length === 0) return run.url;
    npmError = failed
      .map(({ pkg, result }) => {
        const detail = result.code === 0 ? result.stdout.trim() : result.stderr || result.stdout;
        return `${pkg.name}: ${tail(detail || "версия не найдена", 300)}`;
      })
      .join("; ");
    if (attempt < 12) await pause(ctx, `npm-registry-delay-${attempt}`, 10_000);
  }
  throw new Error(
    `publish.yml для ${tag} успешен, но npm не подтвердил публикацию за 2 минуты: ${npmError}`,
  );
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

  const pushed = await ctx.shell("git", ["push", "origin", `HEAD:${branch}`], {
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

  const committed = await ctx.shell(
    "git",
    ["commit", "--only", "-m", "fix(ci): исправить пайплайны перед релизом", "--", ...paths],
    {
      id: `ci-fix-commit-${iteration}`,
      label: `Коммит исправления CI #${iteration}`,
      allowFailure: true,
      timeoutMs: 120_000,
    },
  );
  if (committed.code !== 0) {
    throw new Error(
      `Не удалось создать коммит исправления CI: ${tail(committed.stderr || committed.stdout, 600)}`,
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
  launchForm: {
    submitLabel: "Запустить релиз",
    fields: [
      {
        type: "checks",
        name: "steps",
        label: "Этапы релиза",
        options: DEFAULT_STEPS,
        initial: defaults.steps,
      },
      {
        type: "segmented",
        name: "bump",
        label: "Обновление версии",
        options: [...BUMPS],
        initial: defaults.bump,
      },
      {
        type: "select",
        name: "backend",
        label: "Агент-исполнитель",
        options: [...BACKENDS],
        initial: defaults.backend,
      },
      {
        type: "number",
        name: "maxCiIterations",
        label: "Максимум попыток исправить CI",
        initial: defaults.maxCiIterations,
        min: 1,
        max: 5,
        step: 1,
      },
      {
        type: "textarea",
        name: "comment",
        label: "Комментарий к релизу",
        initial: defaults.comment,
        placeholder: "Что важно учесть в этом релизе",
      },
    ],
  },

  async run(ctx, input) {
    const runCi = hasStep(input.steps, "1)", "ci");
    const runVersion = hasStep(input.steps, "2)", "version");
    const runNpm = hasStep(input.steps, "3)", "npm");
    const runHub = hasStep(input.steps, "4)", "hub");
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
          const currentVersion = pkg.version ?? "0.0.0";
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

    if (runCi) {
      const ciLoop = await ctx.loop<CiLoopState, CiLoopValue>({
        id: "ci-green-loop",
        label: `Доведение пайплайнов до зелёного (до ${input.maxCiIterations})`,
        maxIterations: input.maxCiIterations,
        after: [lastAnchor],
        initial: { fixJobId: undefined },
        async run(state, iterCtx, iteration) {
          const gate = await iterCtx.shell("vp", ["run", "check"], {
            id: "check-gate",
            label: "Полный gate (vp run check)",
            allowFailure: true,
            timeoutMs: 15 * 60_000,
          });

          const branch = preflight.gitState.branch;
          const [commit] = await iterCtx.git.log({ limit: 1 });
          const head = commit?.hash;
          if (gate.code === 0 && head) {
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
            backend: input.backend,
            continueJobId: state.fixJobId,
            retry: { attempts: 2, delayMs: 2000, on: ["transport_error", "provider_error"] },
            task:
              `Итерация #${iteration} подготовки релиза Projector (${currentVersion} → ${nextVersion}).\n` +
              `Нужно довести локальный gate и GitHub Actions до зелёного состояния:\n` +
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
          const fixHead = await commitAndPushCiFix(iterCtx, branch, head, fix.files, iteration);

          return {
            done: false,
            value: {
              green: false,
              gateCode: gate.code,
              failedRuns: failedRuns.length,
              fixHead,
              issue: undefined,
            },
            next: { fixJobId: fix.jobId },
          };
        },
      });

      lastAnchor = "ci-green-loop";
      ciSummary = {
        green: !ciLoop.exhausted && ciLoop.value?.green === true,
        iterations: ciLoop.iterations,
        gateCode: ciLoop.value?.gateCode ?? 1,
        issue: ciLoop.value?.issue,
      };

      if (!ciSummary.green) {
        const issue = ciLoop.value?.issue;
        const waitingForCi = issue?.startsWith("Ожидаются результаты");
        const decision = await ctx.ask({
          id: "ci-still-red",
          label: "Проверка CI требует решения",
          after: [lastAnchor],
          prompt: waitingForCi
            ? `${issue} Запуски не появились после минуты ожидания. Продолжить без подтверждения CI или остановить релиз?`
            : `${issue ?? `За ${ciLoop.iterations} итераций не удалось полностью довести пайплайны/gate до зелёного.`} Продолжить релиз или остановиться?`,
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
          return {
            status: "stopped-at-ci",
            currentVersion,
            nextVersion,
            ciSummary,
            manualSteps: ["Довести GitHub Actions и `vp run check` до зелёного и повторить релиз."],
          };
        }
      }
    }

    // 2. Версии (lockstep) и CHANGELOG.md + проверка build:distribution
    let versionResult: { updated: boolean; version: string; jobId?: string } = {
      updated: false,
      version: currentVersion,
    };

    if (runVersion) {
      const versionJob = await ctx.agent({
        id: "bump-version-changelog",
        label: `Версия ${nextVersion} и CHANGELOG.md`,
        backend: input.backend,
        after: [lastAnchor],
        retry: { attempts: 2, delayMs: 2000, on: ["transport_error", "provider_error"] },
        task:
          `Обнови версию Projector с ${currentVersion} до ${nextVersion} (тип обновления: ${input.bump}) и переведи CHANGELOG.md на новую версию:\n` +
          `1. Подними "version" до "${nextVersion}" в корневом package.json и во всех workspace-пакетах (packages/*/package.json) в lockstep.\n` +
          `2. Переведи секцию Unreleased / актуальные изменения в CHANGELOG.md на секцию [${nextVersion}] с сегодняшней датой, опираясь на git log с последнего тега.\n` +
          `3. Отформатируй изменённые файлы только через \`vp fmt\`.\n` +
          `Коммиты и теги пока НЕ пушь — это будет отдельный подтверждаемый шаг.\n` +
          `Последние коммиты:\n${preflight.gitState.recentCommits.join("\n")}${commentBlock}`,
      });
      lastAnchor = "bump-version-changelog";

      const distCheck = await ctx.shell("vp", ["run", "build:distribution"], {
        id: "verify-distribution",
        label: "Сборка и самопроверка дистрибуции",
        after: [lastAnchor],
        allowFailure: true,
        timeoutMs: 15 * 60_000,
      });
      lastAnchor = "verify-distribution";

      if (distCheck.code !== 0) {
        await ctx.agent({
          id: "fix-distribution",
          label: "Починка сборки дистрибуции",
          backend: input.backend,
          continueJobId: versionJob.jobId,
          after: [lastAnchor],
          task:
            `\`vp run build:distribution\` завершился с кодом ${distCheck.code}. Исправь расхождение версий/манифестов/сборки и повторно прогони \`vp run build:distribution\` до зелёного:\n` +
            `\`\`\`\n${tail(distCheck.stderr || distCheck.stdout, 3500)}\n\`\`\``,
        });
        lastAnchor = "fix-distribution";
      }

      versionResult = { updated: true, version: nextVersion, jobId: versionJob.jobId };
    }

    // 3. Публикация в npm через OIDC из GitHub Release (с явным подтверждением пользователя)
    let npmResult: {
      published: boolean;
      skipped?: boolean;
      jobId?: string;
      summary?: string;
      runUrl?: string;
    } = {
      published: false,
      skipped: !runNpm,
    };

    if (runNpm) {
      const targetVersion = versionResult.version;
      const dirtyNow = await ctx.git.status();
      const confirmPublish = await ctx.ask({
        id: "confirm-npm-release",
        label: `Подтверждение релиза v${targetVersion}`,
        after: [lastAnchor],
        prompt:
          `Готов к публикации v${targetVersion} на ветке ${preflight.gitState.branch} (изменённых файлов: ${dirtyNow.length}).\n` +
          `Агент создаст коммит релиза, тег v${targetVersion}, отправит их в origin и создаст GitHub Release, который запустит .github/workflows/publish.yml через OIDC (без NPM_TOKEN). Продолжить?`,
        options: [
          { id: "publish", label: `Опубликовать v${targetVersion}` },
          { id: "skip", label: "Пропустить публикацию в npm" },
        ],
      });
      lastAnchor = "confirm-npm-release";

      if (confirmPublish === "publish") {
        const publishJob = await ctx.agent({
          id: "publish-npm-oidc",
          label: `Релиз v${targetVersion} и OIDC publish`,
          backend: input.backend,
          after: [lastAnchor],
          retry: { attempts: 2, delayMs: 2000, on: ["transport_error", "provider_error"] },
          task:
            `Опубликуй версию v${targetVersion} Projector в npm через OIDC из GitHub Release:\n` +
            `1. Убедись, что \`vp run check\` зелёный, закоммить изменения релиза (если есть незакоммиченные правки версий/CHANGELOG) и запушь ветку ${preflight.gitState.branch}.\n` +
            `2. Создай аннотированный тег v${targetVersion} и запушь его в origin.\n` +
            `3. Создай GitHub Release для тега v${targetVersion} (через \`gh release create\`) с заметками из CHANGELOG.md — это автоматически запустит \`.github/workflows/publish.yml\` для packages/ide, packages/native, packages/hub и packages/plugin-api. NPM_TOKEN НЕ добавляй.\n` +
            `4. Верни URL созданного GitHub Release. Не сообщай об успешной публикации: результат publish.yml и наличие пакетов в npm отдельно проверит оркестратор.${commentBlock}`,
        });
        lastAnchor = "publish-npm-oidc";
        const runUrl = await ctx.step(
          "verify-npm-publication",
          () => verifyNpmPublication(ctx, targetVersion),
          {
            label: `Проверка publish.yml и npm для v${targetVersion}`,
            after: [lastAnchor],
          },
        );
        lastAnchor = "verify-npm-publication";
        npmResult = {
          published: true,
          jobId: publishJob.jobId,
          summary: tail(publishJob.result, 1500),
          runUrl,
        };
      } else {
        npmResult = { published: false, skipped: true };
        manualSteps.push(`Создать тег v${targetVersion} и GitHub Release для OIDC-публикации.`);
      }
    }

    // 4. Обновление hub и проверка работы с новой версией
    let hubResult: { updated: boolean; skipped?: boolean; jobId?: string; summary?: string } = {
      updated: false,
      skipped: !runHub,
    };

    if (runHub) {
      const targetVersion = versionResult.version;
      const hubJob = await ctx.agent({
        id: "update-hub",
        label: `Обновление Hub (${targetVersion})`,
        backend: input.backend,
        after: [lastAnchor],
        retry: { attempts: 2, delayMs: 2000, on: ["transport_error", "provider_error"] },
        task:
          `Обнови Projector Hub до версии ${targetVersion} и проверь, что он корректно запускается и работает с новой версией.\n` +
          `Опирайся на docs/distribution.md и docs/hub.md. Если для деплоя/перезапуска на удалённой машине нужны ручные действия — чётко перечисли их в ответе.${commentBlock}`,
      });
      lastAnchor = "update-hub";
      hubResult = {
        updated: true,
        jobId: hubJob.jobId,
        summary: tail(hubJob.result, 1500),
      };
    }

    // Финальный отчёт релиза
    return ctx.step(
      "release-report",
      () => ({
        previousVersion: currentVersion,
        version: versionResult.version,
        branch: preflight.gitState.branch,
        bump: input.bump,
        backend: input.backend,
        ci: ciSummary,
        versionStep: versionResult,
        npm: npmResult,
        hub: hubResult,
        manualSteps,
      }),
      {
        label: "Итоговый отчёт релиза",
        after: [lastAnchor],
      },
    );
  },
});
