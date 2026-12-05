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
  id: "project/synthetic-subcheck",
  title: "Синтетическая подпроверка (дочерний)",
  description:
    "Дочерний workflow без LLM-вызовов: имитирует проверку политики и возвращает структурированный вердикт.",
  input: z
    .object({
      topic: z.string().default("demo"),
      profile: z.enum(["fast", "deep"]).default("fast"),
      delayMs: z.number().int().min(0).max(5000).default(250),
    })
    .default({ topic: "demo", profile: "fast", delayMs: 250 }),
  output: z.object({
    passed: z.boolean(),
    score: z.number(),
    checks: z.array(z.string()),
    profile: z.string(),
  }),

  async run(ctx, input) {
    const checks = await ctx.step(
      "collect-checks",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        return input.profile === "deep"
          ? ["schema", "security", "perf", "rollback"]
          : ["schema", "security"];
      },
      { label: "Список проверок", input },
    );

    const score = await ctx.step(
      "score-checks",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        return input.profile === "deep" ? 98 : 92;
      },
      { label: "Подсчёт оценки", input: { topic: input.topic, checks } },
    );

    return {
      passed: true,
      score,
      checks,
      profile: input.profile,
    };
  },
});
