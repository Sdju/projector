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

const DEMO_SCRIPT = `
const progress = usePersist("progress", 0);
const stage = usePersist("stage", "ожидание");
const samples = usePersist("samples", () => [12, 24, 18]);
const scale = usePersist("scale", 1);
const frequency = usePersist("frequency", 2);

// Локальная память вкладки: не пишется на сервер и не сбрасывается при внешних обновлениях data
const showGrid = ref(true);
const externalTicks = ref(0);
watch(progress, () => {
  externalTicks.value += 1;
});

const wavePath = computed(() => {
  const amp = Math.min(48, Math.max(8, 12 + (progress.value / 100) * 28 * scale.value));
  const freq = Math.max(0.5, Number(frequency.value) || 1);
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const x = 16 + (i / 60) * 388;
    const y = 70 - Math.sin((i / 60) * Math.PI * 2 * freq) * amp;
    pts.push((i === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1));
  }
  return pts.join(" ");
});

const sampleDots = computed(() => {
  const list = Array.isArray(samples.value) ? samples.value : [];
  if (!list.length) return [];
  const step = list.length > 1 ? 388 / (list.length - 1) : 0;
  return list.map((raw, index) => {
    const val = Math.max(0, Math.min(120, Number(raw) * scale.value));
    return {
      x: 16 + index * step,
      y: 124 - (val / 120) * 104,
      label: Math.round(val),
    };
  });
});

return {
  progress,
  stage,
  samples,
  scale,
  frequency,
  showGrid,
  externalTicks,
  wavePath,
  sampleDots,
};
`.trim();

const PLOTTER_TEMPLATE = `
<Card title="Интерактивный плоттер (view + usePersist)" hint="Ползунки сохраняются в doc.data; workflow обновляет progress и samples извне">
  <div style="display:grid;gap:12px;">
    <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center;">
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
        <span>Масштаб ({{ Number(scale).toFixed(2) }}×)</span>
        <input type="range" min="0.5" max="2" step="0.05" :value="scale" @input="scale = Number($event.target.value)" />
      </label>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
        <span>Частота ({{ Number(frequency).toFixed(1) }})</span>
        <input type="range" min="1" max="5" step="0.5" :value="frequency" @input="frequency = Number($event.target.value)" />
      </label>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;">
        <input type="checkbox" v-model="showGrid" />
        <span>Сетка (локальный ref)</span>
      </label>
    </div>
    <svg viewBox="0 0 420 140" style="width:100%;max-width:560px;height:150px;border:1px solid var(--border, #333);border-radius:8px;background:var(--surface-2, rgba(127,127,127,0.06));">
      <g v-if="showGrid" stroke="currentColor" stroke-opacity="0.14" stroke-dasharray="3 3">
        <line x1="16" y1="35" x2="404" y2="35" />
        <line x1="16" y1="70" x2="404" y2="70" />
        <line x1="16" y1="105" x2="404" y2="105" />
        <line x1="113" y1="14" x2="113" y2="126" />
        <line x1="210" y1="14" x2="210" y2="126" />
        <line x1="307" y1="14" x2="307" y2="126" />
      </g>
      <path :d="wavePath" fill="none" stroke="var(--accent, #4f8cff)" stroke-width="2.2" />
      <g v-for="(dot, i) in sampleDots" :key="i">
        <circle :cx="dot.x" :cy="dot.y" r="4.5" fill="var(--success, #3fb950)" />
        <text :x="dot.x" :y="dot.y - 8" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.8">{{ dot.label }}</text>
      </g>
      <rect x="16" y="128" width="388" height="4" rx="2" fill="currentColor" opacity="0.14" />
      <rect x="16" y="128" :width="Math.max(0, Math.min(388, (progress / 100) * 388))" height="4" rx="2" fill="var(--accent, #4f8cff)" />
    </svg>
    <div style="font-size:12px;opacity:0.8;">
      Этап из workflow: <strong>{{ stage }}</strong> · Прогресс: <strong>{{ progress }}%</strong> · Реакций <code>watch</code> на внешние обновления: <strong>{{ externalTicks }}</strong>
    </div>
  </div>
</Card>
`.trim();

const CALC_SCRIPT = `
const scale = usePersist("scale", 1);
const progress = usePersist("progress", 0);
const bonus = ref(10);
const effective = computed(() => Math.round(progress.value * scale.value + bonus.value));
function resetScale() {
  scale.value = 1;
}
return { bonus, effective, resetScale };
`.trim();

const CALC_TEMPLATE = `
<Card title="Калькулятор (локальный script + общий usePersist)" hint="Делит scale и progress с плоттером; bonus — локальный ref этого блока">
  <div style="display:grid;gap:12px;">
    <Row>
      <Stat label="Прогресс (workflow)" :value="progress + '%'" />
      <Stat label="Масштаб (usePersist)" :value="Number(scale).toFixed(2) + '×'" />
      <Stat label="Итоговый балл" :value="effective" hint="progress × scale + bonus" />
    </Row>
    <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;">
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
        <span>Локальный бонус: {{ bonus }}</span>
        <input type="range" min="0" max="50" step="5" :value="bonus" @input="bonus = Number($event.target.value)" />
      </label>
      <Button @click="resetScale">Сбросить scale = 1</Button>
    </div>
  </div>
</Card>
`.trim();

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
    { id: "plotter", type: "view" as const, template: PLOTTER_TEMPLATE },
    { id: "calc", type: "view" as const, template: CALC_TEMPLATE, script: CALC_SCRIPT },
  ];
}

function paint(
  canvas: WorkflowContext["canvas"],
  upsert: ReturnType<typeof board>,
  setData: Record<string, unknown>,
  withScript = false,
) {
  if (!canvas) return;
  const snap = canvas.read();
  const ids = new Set([
    ...snap.blocks.map((block) => block.id),
    ...upsert.map((block) => block.id),
  ]);
  const preferred = [
    "heading",
    "brief",
    "plotter",
    "calc",
    "board",
    "progress",
    "pipeline",
    "score",
    canvas.blockId,
  ];
  canvas.patch({
    baseRevision: snap.revision,
    ...(withScript ? { script: DEMO_SCRIPT } : {}),
    setData,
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
    "Стенд без LLM и без записи в файлы: интерактивные view-блоки (плоттер + калькулятор), общий script, usePersist и внешние обновления data из workflow, плюс ctx.ask.",
  input: inputSchema,

  async run(ctx, input) {
    const canvas = ctx.canvas;
    const topic = clip(input.topic, 200);

    await ctx.step(
      "collect",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        paint(
          canvas,
          board(topic, 0, `Сбор по теме «${topic}»`, 15, "старт"),
          { stage: "Сбор", progress: 15, samples: [12, 24, 18] },
          true,
        );
        return { topic };
      },
      { label: "Сбор", input: { topic } },
    );

    await ctx.step(
      "check",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        paint(
          canvas,
          board(topic, 1, "Проверка блоков, usePersist и реактивного плоттера", 55, "середина"),
          { stage: "Проверка", progress: 55, samples: [12, 24, 18, 46, 55] },
        );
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
            ? `Canvas «${canvas.id.slice(0, 8)}…» обновляется. Покрутите ползунки плоттера (usePersist) и подтвердите завершение:`
            : "Canvas не привязан. Всё равно отметить стенд готовым?",
          options: [
            { id: "ship", label: "Готово" },
            { id: "hold", label: "Оставить черновик" },
          ],
        })
      : "ship";

    const shipped = decision === "ship";
    const userScale = await ctx.step(
      "finish",
      async () => {
        await sleep(input.delayMs, ctx.signal);
        const currentScale = canvas?.read().data?.scale;
        const scaleLabel =
          typeof currentScale === "number" ? ` · ваш scale=${currentScale.toFixed(2)}×` : "";
        paint(
          canvas,
          board(
            topic,
            3,
            (shipped ? "Стенд закрыт как готовый" : "Оставлен черновик") + scaleLabel,
            shipped ? 100 : 70,
            shipped ? "готово" : "черновик",
          ),
          {
            stage: shipped ? "Готово" : "Черновик",
            progress: shipped ? 100 : 70,
            samples: shipped ? [12, 24, 18, 46, 55, 82, 100] : [12, 24, 18, 46, 55, 70],
          },
        );
        return typeof currentScale === "number" ? currentScale : 1;
      },
      { label: "Итог", after: input.askConfirm ? ["approve"] : ["check"] },
    );

    return {
      topic,
      canvas: canvas ? { id: canvas.id, blockId: canvas.blockId } : null,
      decision,
      shipped,
      userScale,
    };
  },
});
