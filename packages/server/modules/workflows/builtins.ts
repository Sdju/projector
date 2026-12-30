import {
  COMMIT_MESSAGE_ROLE,
  DEFAULT_COMMIT_MESSAGE_PROMPT,
} from "@ai-projector/core/modules/agent-role/index.ts";
import {
  BUILTIN_COMMIT_MESSAGE_WORKFLOW_ID,
  BUILTIN_REVIEW_DIFF_WORKFLOW_ID,
  defineWorkflow,
  z,
  type WorkflowDefinition,
} from "@ai-projector/core/modules/workflows/index.ts";
import { HttpError } from "../http/index.ts";
import { REVIEW_DIFF_WORKFLOW_TEMPLATE, reviewDiffWorkflow } from "./builtin-review.ts";

import { mergeWorkflow, mergeTemplate } from "./builtin-merge.ts";
const MAX_DIFF_CHARS = 20_000;

export interface CommitMessageWorkflowInput {
  stageAll?: boolean;
}

export interface CommitMessageWorkflowOutput {
  message: string;
  staged: boolean;
}

function cleanGeneratedMessage(text: string): string {
  let value = text.trim();
  const fenced = value.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
  if (fenced) value = fenced[1]!.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function isStaged(entry: { index: string; worktree: string }): boolean {
  return entry.index !== " " && entry.index !== "?";
}

export const commitMessageWorkflow = defineWorkflow<
  CommitMessageWorkflowInput,
  CommitMessageWorkflowOutput
>({
  id: BUILTIN_COMMIT_MESSAGE_WORKFLOW_ID,
  title: "Сообщение коммита",
  description:
    "Собирает последние коммиты и diff Git, очищает контекст, вызывает роль commit-message и возвращает готовое сообщение коммита.",
  slot: "git.commitMessage",
  input: z
    .object({
      stageAll: z.boolean().default(false).meta({ title: "Включить незастейдженные изменения" }),
    })
    .default({ stageAll: false }),
  async run(ctx, rawInput) {
    const input = rawInput ?? {};
    const collected = await ctx.step(
      "collect-git",
      async () => {
        if (!(await ctx.git.available())) {
          throw new HttpError(409, "В этой папке нет Git-репозитория");
        }
        const status = await ctx.git.status();
        if (!status.length) {
          throw new HttpError(409, "Нет изменений для описания коммита");
        }
        const hasStaged = status.some(isStaged);
        const staged = hasStaged && !input.stageAll;

        const recentCommits = await ctx.git.log({ limit: 5 });
        const recentSubjects = recentCommits.map((commit) => commit.subject.trim()).filter(Boolean);

        const sections: string[] = [];
        if (recentSubjects.length) {
          sections.push(`Последние коммиты:\n${recentSubjects.join("\n")}`);
        }

        if (staged) {
          const [stat, diff] = await Promise.all([
            ctx.git.diff({ staged: true, stat: true }),
            ctx.git.diff({ staged: true, maxChars: MAX_DIFF_CHARS }),
          ]);
          if (stat.trim()) sections.push(`Сводка (staged):\n${stat.trim()}`);
          if (diff.trim()) sections.push(`Diff (staged):\n${diff}`);
        } else {
          const [stagedStat, workStat, stagedDiff, workDiff] = await Promise.all([
            hasStaged ? ctx.git.diff({ staged: true, stat: true }) : Promise.resolve(""),
            ctx.git.diff({ staged: false, stat: true }),
            hasStaged
              ? ctx.git.diff({ staged: true, maxChars: MAX_DIFF_CHARS })
              : Promise.resolve(""),
            ctx.git.diff({ staged: false, maxChars: MAX_DIFF_CHARS }),
          ]);
          const untracked = status
            .filter((entry) => entry.index === "?")
            .map((entry) => entry.path);
          const stat = [stagedStat.trim(), workStat.trim()].filter(Boolean).join("\n");
          if (stat) sections.push(`Сводка:\n${stat}`);
          if (untracked.length) sections.push(`Новые файлы:\n${untracked.slice(0, 50).join("\n")}`);
          const combinedDiff = [stagedDiff.trim(), workDiff.trim()].filter(Boolean).join("\n\n");
          if (combinedDiff) sections.push(`Diff:\n${combinedDiff.slice(0, MAX_DIFF_CHARS)}`);
        }

        return { staged, prompt: sections.join("\n\n") };
      },
      { label: "Сбор истории и diff Git" },
    );

    const draft = await ctx.llm({
      id: "generate-message",
      label: "Генерация сообщения коммита",
      role: COMMIT_MESSAGE_ROLE,
      system: DEFAULT_COMMIT_MESSAGE_PROMPT,
      prompt: collected.prompt,
      maxOutputTokens: 300,
      preferDefaultModel: true,
    });

    const message = await ctx.step(
      "clean-message",
      () => {
        const cleaned = cleanGeneratedMessage(draft.text);
        if (!cleaned) throw new HttpError(502, "Модель вернула пустое сообщение коммита");
        return cleaned;
      },
      { label: "Очистка ответа" },
    );

    return { message, staged: collected.staged };
  },
});

export const BUILTIN_WORKFLOWS: readonly WorkflowDefinition<any, any>[] = [
  mergeWorkflow,
  commitMessageWorkflow,
  reviewDiffWorkflow,
];

export const BUILTIN_WORKFLOW_TEMPLATES: Record<string, string> = {
  "builtin/merge-worktree": mergeTemplate,
  [BUILTIN_REVIEW_DIFF_WORKFLOW_ID]: REVIEW_DIFF_WORKFLOW_TEMPLATE,
  [BUILTIN_COMMIT_MESSAGE_WORKFLOW_ID]: `import { defineWorkflow, z } from "@ai-projector/workflow-api";

/**
 * Кастомный workflow генерации сообщения коммита.
 * Назначьте его в слот "git.commitMessage", чтобы IDE использовала этот скрипт.
 */
export default defineWorkflow({
  id: "custom/commit-message",
  title: "Сообщение коммита (кастомный)",
  description: "Извлекает последние коммиты и diff, очищает контекст и генерирует сообщение коммита.",
  slot: "git.commitMessage",
  input: z.object({ stageAll: z.boolean().default(false) }).default({ stageAll: false }),
  output: z.object({ message: z.string(), staged: z.boolean() }),

  async run(ctx, input) {
    const collected = await ctx.step("collect-git", async () => {
      const status = await ctx.git.status();
      if (!status.length) throw new Error("Нет изменений для описания коммита");

      const hasStaged = status.some((entry) => entry.index !== " " && entry.index !== "?");
      const staged = hasStaged && !input.stageAll;

      const recent = (await ctx.git.log({ limit: 5 }))
        .map((commit) => commit.subject.trim())
        .filter(Boolean);

      const diff = await ctx.git.diff({ staged, maxChars: 20_000 });
      const sections: string[] = [];
      if (recent.length) sections.push(\`Последние коммиты:\\n\${recent.join("\\n")}\`);
      if (diff.trim()) sections.push(\`Diff:\\n\${diff}\`);
      return { staged, prompt: sections.join("\\n\\n") };
    });

    const draft = await ctx.llm({
      id: "generate-message",
      role: "commit-message",
      prompt: collected.prompt,
      maxOutputTokens: 300,
    });

    const message = await ctx.step("clean-message", () =>
      draft.text
        .trim()
        .replace(/^\\\`\\\`\\\`[^\\n]*\\n([\\s\\S]*?)\\n\\\`\\\`\\\`$/, "$1")
        .trim(),
    );

    return { message, staged: collected.staged };
  },
});
`,
};
