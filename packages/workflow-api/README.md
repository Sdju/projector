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

Во время выполнения внутри Projector импорт `@ai-projector/workflow-api` резолвится автоматически без отдельной установки пакета в проект.
