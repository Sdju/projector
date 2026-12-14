import { defineWorkflow, z, type WorkflowContext } from "@ai-projector/workflow-api";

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

const STAGES = ["Сбор", "Проверка", "Итог"] as const;

function clip(text: string, max: number) {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed || "Демо Canvas" : `${trimmed.slice(0, max - 1)}…`;
}

function pipeline(doneThrough: number, note: string) {
  return STAGES.map((title, index) => ({
    title,
    done: index < doneThrough,
    ...(index === doneThrough ? { text: note } : {}),
  }));
}

function board(topic: string, doneThrough: number, note: string, score: number, hint: string) {
  return [
    { id: "heading", type: "heading" as const, text: clip(topic, 200) },
    {
      id: "board",
      type: "group" as const,
      layout: "card" as const,
      title: "Ход",
      children: ["progress", "pipeline", "score"],
    },
    { id: "progress", type: "text" as const, text: note },
    { id: "pipeline", type: "steps" as const, items: pipeline(doneThrough, note) },
    { id: "score", type: "stat" as const, label: "Готовность", value: score, hint },
  ];
}

function paint(canvas: WorkflowContext["canvas"], upsert: ReturnType<typeof board>) {
  if (!canvas) return;
  const snap = canvas.read();
  const ids = new Set([
    ...snap.blocks.map((block) => block.id),
    ...upsert.map((block) => block.id),
  ]);
  const preferred = ["heading", "board", "progress", "pipeline", "score", canvas.blockId];
  canvas.patch({
    baseRevision: snap.revision,
    upsert,
    order: [
      ...preferred.filter((id) => ids.has(id)),
      ...[...ids].filter((id) => !preferred.includes(id)),
    ],
  });
}

const inputSchema = z
  .object({
    topic: z.string().default("Демо Canvas").meta({ title: "Тема" }),
    delayMs: z.number().int().min(0).max(3000).default(400).meta({ title: "Пауза шага, мс" }),
    askConfirm: z.boolean().default(true).meta({ title: "Спросить подтверждение" }),
  })
  .default({ topic: "Демо Canvas", delayMs: 400, askConfirm: true });

export default defineWorkflow({
  id: "project/canvas-preset-demo",
  title: "Демо Canvas из пресета",
  description:
    "Стенд без LLM и без записи в файлы: шаги, текст и счётчик на Canvas, вопрос ctx.ask. Без привязки Canvas шаги всё равно идут в графе запуска.",
  input: inputSchema,

  async run(ctx, input) {
    const canvas = ctx.canvas;
    const topic = clip(input.topic, 200);

    await ctx.step(
      "collect",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        paint(canvas, board(topic, 0, `Сбор по теме «${topic}»`, 10, "старт"));
        return { topic };
      },
      { label: "Сбор", input: { topic } },
    );

    await ctx.step(
      "check",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        paint(canvas, board(topic, 1, "Проверка блоков и привязки запуска", 55, "середина"));
        return { ok: true, bound: Boolean(canvas) };
      },
      { label: "Проверка" },
    );

    const decision = input.askConfirm
      ? await ctx.ask({
          id: "approve",
          label: "Подтверждение демо",
          after: ["check"],
          prompt: canvas
            ? `Canvas «${canvas.id.slice(0, 8)}…» обновляется. Закрыть стенд как готовый?`
            : "Canvas не привязан. Всё равно отметить стенд готовым?",
          options: [
            { id: "ship", label: "Готово" },
            { id: "hold", label: "Оставить черновик" },
          ],
        })
      : "ship";

    const shipped = decision === "ship";
    await ctx.step(
      "finish",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        paint(
          canvas,
          board(
            topic,
            3,
            shipped ? "Стенд закрыт как готовый" : "Оставлен черновик",
            shipped ? 100 : 70,
            shipped ? "готово" : "черновик",
          ),
        );
        return { shipped };
      },
      { label: "Итог", after: input.askConfirm ? ["approve"] : ["check"] },
    );

    return {
      topic,
      canvas: canvas ? { id: canvas.id, blockId: canvas.blockId } : null,
      decision,
      shipped,
    };
  },
});
