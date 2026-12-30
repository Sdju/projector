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

### Многострочный текст

Строки по умолчанию отображаются в одну строку. Для развёрнутого текста укажите `"x-projector-control": "textarea"`. Поле займёт всю ширину формы, а в `input` останется строка с переносами.

```ts
focus: z.string().default("").meta({ title: "Фокус ревью", "x-projector-control": "textarea" }),
```

### Выбор из каталога в форме запуска

Для фиксированного списка используйте `z.enum(...)`. Если варианты зависят от настроек или проекта, укажите источник в метаданных строкового поля.

```ts
input: z.object({
  backend: z.string().default("").meta({ title: "Агент", "x-projector-options": "agent" }),
  role: z.string().default("").meta({ title: "Роль", "x-projector-options": "chat-role" }),
  router: z.string().default("").meta({ title: "Маршрутизатор", "x-projector-options": "router" }),
}),
```

Форма показывает названия и передаёт строковые идентификаторы. В список ролей входят глобальные чат-роли и доверенные чат-роли проекта. Пустая строка позволяет оставить выбор за сценарием. Для обязательного выбора используйте `z.string().min(1)`. Метаданные управляют отображением, проверку входных данных по-прежнему выполняет Zod. При вызове `ctx.agent` явный `backend` имеет приоритет над `router`.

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

## Слияние рабочих копий

Слот `git.mergeWorktree` запускается при принятии копии из Canvas, задания или чата. Встроенный обработчик — `builtin/merge-worktree`. При стандартном fast-forward сервер проверяет ревизии без отдельного запуска. Пользовательский сценарий выполняется и для fast-forward. Для своего сценария укажите `slot: "git.mergeWorktree"` и назначьте его в настройках слотов. Запускайте через действие принятия копии.

Сервер передаёт `{ worktreeId, source: { branch, sha }, target: { branch, sha }, conflicts: string[], resumed: boolean }`. В `ctx.cwd` находится корень подготовленного Git worktree. При fast-forward он указывает на коммит источника, при расхождении веток — на целевой коммит с результатом слияния в индексе. Для просмотра всех изменений сравнивайте индекс с `input.target.sha`.

Исправления подготовьте через `git add`. Для агента используйте `isolate: false`. Не меняйте HEAD и не создавайте коммит. Выполните необходимые проверки и верните `{ status: "ready" }` или `{ status: "blocked", message: "Причина" }`. Сервер независимо проверяет дерево и запрашивает подтверждение исправлений. Сценарий выполняется с правами обычного доверенного workflow. Рабочие копии разделяют Git refs и настройки.
