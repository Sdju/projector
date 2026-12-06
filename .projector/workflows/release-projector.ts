import { defineWorkflow, z } from "@ai-projector/workflow-api";

const STEP_CI = "1) Добиться зелёных пайплайнов в GitHub";
const STEP_VERSION = "2) Обновить версии и перевести Changelog на новую версию";
const STEP_NPM = "3) Опубликовать версии в npm";
const STEP_HUB = "4) Обновить hub";

const DEFAULT_STEPS = [STEP_CI, STEP_VERSION, STEP_NPM, STEP_HUB];
const BUMPS = ["патч", "минор"] as const;
const BACKENDS = ["claude-code", "codex", "opencode", "projector"] as const;
const inputSchema = z.object({
  steps: z.array(z.string()).default(DEFAULT_STEPS),
  bump: z.enum(BUMPS).default("минор"),
  backend: z.enum(BACKENDS).default("claude-code"),
  comment: z.string().default(""),
  maxCiIterations: z.number().int().min(1).max(5).default(3),
});
const defaults = inputSchema.parse({});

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

export default defineWorkflow({
  id: "project/release-projector",
  title: "Публикация версии Projector",
  description:
    "Пошаговый релиз Projector: параллельный preflight, цикл доведения CI и gate до зелёного, lockstep-обновление версий и CHANGELOG.md, подтверждение и OIDC-публикация в npm, обновление hub.",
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

    // 0. Параллельный preflight: git-состояние + текущий статус GitHub Actions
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
            dirtyFiles: status.map((s) => `${s.index}${s.worktree} ${s.path}`.trim()),
            recentCommits: log.map((c) => `${c.hash.slice(0, 7)} ${c.subject}`),
            currentVersion,
            nextVersion,
          };
        },
      },

      ghCi: {
        label: "Статус GitHub Actions",
        run: async (_deps, nodeCtx) => {
          const res = await nodeCtx.shell(
            "gh",
            [
              "run",
              "list",
              "--limit",
              "5",
              "--json",
              "databaseId,workflowName,status,conclusion,headBranch,displayTitle,url",
            ],
            { allowFailure: true, timeoutMs: 30_000 },
          );
          if (res.code !== 0) {
            return {
              available: false,
              error: tail(res.stderr || res.stdout, 600),
              runs: [] as Record<string, unknown>[],
            };
          }
          try {
            const runs = JSON.parse(res.stdout) as Record<string, unknown>[];
            return { available: true, runs };
          } catch {
            return {
              available: false,
              error: "Не удалось разобрать вывод gh run list",
              runs: [] as Record<string, unknown>[],
            };
          }
        },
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
    let ciSummary: { green: boolean; iterations: number; gateCode: number; skipped?: boolean } = {
      green: true,
      iterations: 0,
      gateCode: 0,
      skipped: true,
    };

    if (runCi) {
      const ciLoop = await ctx.loop({
        id: "ci-green-loop",
        label: `Доведение пайплайнов до зелёного (до ${input.maxCiIterations})`,
        maxIterations: input.maxCiIterations,
        after: [lastAnchor],
        initial: { fixJobId: undefined as string | undefined },
        async run(state, iterCtx, iteration) {
          const gate = await iterCtx.shell("vp", ["run", "check"], {
            id: "check-gate",
            label: "Полный gate (vp run check)",
            allowFailure: true,
            timeoutMs: 15 * 60_000,
          });

          const ghCheck = await iterCtx.shell(
            "gh",
            [
              "run",
              "list",
              "--limit",
              "5",
              "--json",
              "databaseId,workflowName,status,conclusion,headBranch,displayTitle",
            ],
            {
              id: "gh-runs",
              label: "Проверка джобов GitHub Actions",
              allowFailure: true,
              timeoutMs: 30_000,
            },
          );

          let failedRuns: Record<string, unknown>[] = [];
          if (ghCheck.code === 0) {
            try {
              const runs = JSON.parse(ghCheck.stdout) as Record<string, unknown>[];
              failedRuns = runs.filter(
                (r) =>
                  r.headBranch === preflight.gitState.branch &&
                  (r.conclusion === "failure" || r.conclusion === "cancelled"),
              );
            } catch {
              // ignore parse error
            }
          }

          if (gate.code === 0 && failedRuns.length === 0) {
            return {
              done: true,
              value: { green: true, gateCode: 0, failedRuns: 0 },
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
                ? `- Упавшие GitHub Actions на ветке ${preflight.gitState.branch}:\n${JSON.stringify(failedRuns, null, 2)}\nПосмотри логи через \`gh run view <id> --log-failed\`, воспроизведи точечно и исправь.\n`
                : "") +
              `- Форматирование делай только через \`vp fmt\`. Перед завершением хода убедись, что исправление воспроизведено и проверено.${commentBlock}`,
          });

          return {
            done: false,
            next: { fixJobId: fix.jobId },
          };
        },
      });

      lastAnchor = "ci-green-loop";
      ciSummary = {
        green: !ciLoop.exhausted && ciLoop.value?.green === true,
        iterations: ciLoop.iterations,
        gateCode: ciLoop.value?.gateCode ?? 1,
      };

      if (!ciSummary.green) {
        const decision = await ctx.ask({
          id: "ci-still-red",
          label: "Пайплайны всё ещё красные",
          after: [lastAnchor],
          prompt: `За ${ciLoop.iterations} итераций не удалось полностью довести пайплайны/gate до зелёного. Продолжить релиз или остановиться?`,
          options: [
            { id: "stop", label: "Остановить релиз" },
            { id: "continue", label: "Продолжить несмотря на сбой" },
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
    let npmResult: { published: boolean; skipped?: boolean; jobId?: string; summary?: string } = {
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
            `3. Создай GitHub Release для тега v${targetVersion} (через \`gh release create\`) с заметками из CHANGELOG.md — это автоматически запустит \`.github/workflows/publish.yml\` для packages/ide, packages/native и packages/hub (и plugin-api, если включён). NPM_TOKEN НЕ добавляй.\n` +
            `4. Дождись статуса workflow \`publish.yml\` (\`gh run list --workflow=publish.yml\` / \`gh run watch\`) и зафиксируй опубликованные пакеты.${commentBlock}`,
        });
        lastAnchor = "publish-npm-oidc";
        npmResult = {
          published: true,
          jobId: publishJob.jobId,
          summary: tail(publishJob.result, 1500),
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
