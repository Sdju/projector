import { defineWorkflow, z } from "@ai-projector/workflow-api";

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Запуск остановлен."));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Запуск остановлен."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export default defineWorkflow({
  id: "project/synthetic-dag-demo",
  title: "Синтетический DAG + Sub-workflow (тест UI)",
  description:
    "Безопасный стенд без LLM и без изменения файлов: роутер, fan-out (1 → 3), fan-in (2 → 1 и 3 → 1), дочерний workflow, цикл «разработчик ↔ ревьюер», вопрос пользователю и вложенный parallel.",
  input: z
    .object({
      topic: z.string().default("Новая фича"),
      mode: z.enum(["fast", "deep"]).default("deep"),
      askConfirm: z.boolean().default(true),
      maxLoopIterations: z.number().int().min(1).max(6).default(3),
      passOnIteration: z.number().int().min(1).max(6).default(2),
      delayMs: z.number().int().min(0).max(5000).default(350),
    })
    .default({
      topic: "Новая фича",
      mode: "deep",
      askConfirm: true,
      maxLoopIterations: 3,
      passOnIteration: 2,
      delayMs: 350,
    }),

  async run(ctx, input) {
    const dag = await ctx.dag({
      router: {
        label: "Роутер сложности",
        input: { topic: input.topic, mode: input.mode },
        run: async () => {
          await sleep(input.delayMs, ctx.signal);
          const deep = input.mode === "deep";
          return {
            profile: input.mode,
            model: deep ? "claude-opus-4-6" : "claude-sonnet-4-6",
            thinking: deep ? "high" : "low",
          };
        },
      },

      spec: {
        label: "Спецификация (ветка 1)",
        after: ["router"],
        run: async ({ router }) => {
          await sleep(input.delayMs * 1.4, ctx.signal);
          return {
            title: `План: ${input.topic}`,
            model: router.model,
            thinking: router.thinking,
            items: ["Контракт API", "Рантайм", "UI и тесты"],
          };
        },
      },

      risks: {
        label: "Оценка рисков (ветка 2)",
        after: ["router"],
        run: async ({ router }) => {
          await sleep(input.delayMs * 1.1, ctx.signal);
          return {
            level: router.profile === "deep" ? "medium" : "low",
            notes: ["Обратная совместимость", "Отмена по AbortSignal"],
          };
        },
      },

      subcheck: {
        label: "Дочерняя проверка (ветка 3)",
        after: ["router"],
        run: async ({ router }, nodeCtx) => {
          return nodeCtx.workflow(
            "project/synthetic-subcheck",
            {
              topic: input.topic,
              profile: router.profile,
              delayMs: Math.round(input.delayMs * 0.7),
            },
            { id: "run-subcheck", label: "Вызов synthetic-subcheck" },
          );
        },
      },

      synthesis: {
        label: "Слияние плана и рисков (fan-in)",
        after: ["spec", "risks"],
        run: async ({ spec, risks }) => {
          await sleep(input.delayMs, ctx.signal);
          return {
            summary: `${spec.title} · риск: ${risks.level}`,
            steps: spec.items.length,
            warnings: risks.notes.length,
          };
        },
      },

      merge: {
        label: "Итоговый fan-in (все ветки)",
        after: ["synthesis", "subcheck"],
        run: async ({ synthesis, subcheck }) => {
          await sleep(input.delayMs, ctx.signal);
          return {
            ready: subcheck.passed,
            score: subcheck.score,
            summary: synthesis.summary,
            checks: subcheck.checks,
          };
        },
      },
    });

    const devReviewLoop = await ctx.loop({
      id: "dev-review-loop",
      label: `Цикл разработчик ↔ ревьюер (до ${input.maxLoopIterations})`,
      maxIterations: input.maxLoopIterations,
      after: ["merge"],
      initial: {
        draft: dag.merge.summary,
        feedback: [] as string[],
      },
      async run(state, iterCtx, iteration) {
        const patch = await iterCtx.step(
          "implement",
          async () => {
            await sleep(input.delayMs, iterCtx.signal);
            return {
              attempt: iteration,
              model: dag.router.model,
              thinking: dag.router.thinking,
              appliedFixes: state.feedback,
              summary: `${state.draft} · правка #${iteration}`,
            };
          },
          {
            label: "Агент-разработчик",
            input: { iteration, feedback: state.feedback },
          },
        );

        const review = await iterCtx.step(
          "review",
          async () => {
            await sleep(input.delayMs * 0.9, iterCtx.signal);
            const approved = iteration >= input.passOnIteration;
            return {
              approved,
              comments: approved
                ? []
                : [`Итерация ${iteration}: добавить проверку крайних случаев`],
            };
          },
          {
            label: "Агент-ревьюер",
            input: patch,
          },
        );

        if (review.approved) {
          return {
            done: true,
            value: { draft: patch.summary, feedback: review.comments },
          };
        }
        return {
          done: false,
          next: { draft: patch.summary, feedback: review.comments },
        };
      },
    });

    const decision = input.askConfirm
      ? await ctx.ask({
          id: "approve",
          label: "Подтверждение релиз-чека",
          after: ["dev-review-loop"],
          prompt: `Оценка готовности: ${dag.merge.score}/100, цикл ревью завершён за ${devReviewLoop.iterations} итер. Продолжить финальную проверку?`,
          options: [
            { id: "ship", label: "Продолжить (ship)" },
            { id: "dry-run", label: "Только dry-run" },
          ],
        })
      : "ship";

    const finalChecks = await ctx.parallel(
      {
        lint: async (branchCtx) =>
          branchCtx.step(
            "lint-sim",
            async () => {
              await sleep(input.delayMs, branchCtx.signal);
              return { ok: true, mode: decision };
            },
            { label: "Симуляция lint" },
          ),
        smoke: async (branchCtx) =>
          branchCtx.step(
            "smoke-sim",
            async () => {
              await sleep(input.delayMs * 1.2, branchCtx.signal);
              return { ok: true, checks: dag.merge.checks.length };
            },
            { label: "Симуляция smoke" },
          ),
      },
      {
        id: "final-parallel",
        label: "Финальные параллельные проверки",
        after: input.askConfirm ? ["approve"] : ["dev-review-loop"],
      },
    );

    return {
      topic: input.topic,
      router: dag.router,
      devReviewLoop,
      decision,
      merge: dag.merge,
      finalChecks,
    };
  },
});
