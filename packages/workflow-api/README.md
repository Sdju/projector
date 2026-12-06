# @ai-projector/workflow-api

Публичный SDK для написания workflows Projector (`.projector/workflows/*.ts` и `$XDG_DATA_HOME/projector/workflows/scripts/*.ts`).

```ts
import { defineWorkflow, z } from "@ai-projector/workflow-api";

export default defineWorkflow({
  id: "custom/commit-message",
  title: "Сообщение коммита",
  slot: "git.commitMessage",
  input: z.object({ stageAll: z.boolean().default(false) }),
  output: z.string(),

  async run(ctx, input) {
    const diff = await ctx.step("diff", () => ctx.git.diff({ staged: !input.stageAll }));
    const res = await ctx.llm({ role: "commit-message", prompt: diff });
    return res.text.trim();
  },
});
```

Из любого workflow можно вызывать другие workflows по ID или по слоту IDE:

```ts
const summary = await ctx.workflow<string>("user/summarize", { text });
const commitMsg = await ctx.slot<string>("git.commitMessage", { stageAll: true });
```

Карточка Workflows строит поля запуска по входной Zod-схеме и показывает значения по умолчанию. Для подписей и подсказок используйте `.meta({ title, description })`. Схему и редактор JSON можно открыть в той же карточке. Если нужна форма со своим набором полей и подписью кнопки, задайте `launchForm`. Имена её полей становятся ключами объекта `input`, а схема `input` проверяет значения при запуске.

```ts
launchForm: {
  submitLabel: "Сформировать сообщение",
  fields: [
    { name: "notes", label: "Заметки", type: "textarea", initial: "" },
  ],
},
```

Для динамического роутинга моделей и уровней размышлений в `ctx.llm` и `ctx.agent` доступны `provider`, `model`, `thinking` и `thinkingBudget` (мерджатся поверх `role.selection`), а для графов fan-out / fan-in — `ctx.dag(...)` и `after`:

```ts
const graph = await ctx.dag({
  plan: { run: (_, c) => c.llm({ prompt: "План", thinking: "low" }) },
  tests: {
    after: ["plan"],
    run: ({ plan }, c) => c.agent({ task: plan.text, model: "claude-sonnet-4-6" }),
  },
  impl: {
    after: ["plan"],
    run: ({ plan }, c) => c.agent({ task: plan.text, model: "claude-opus-4-6", thinking: "high" }),
  },
  review: {
    after: ["tests", "impl"],
    run: ({ tests, impl }, c) => c.llm({ prompt: `${tests.result}\n${impl.result}` }),
  },
});
```

Во время выполнения внутри Projector импорт `@ai-projector/workflow-api` резолвится автоматически без отдельной установки пакета в проект.
