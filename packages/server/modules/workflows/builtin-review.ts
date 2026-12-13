import {
  BUILTIN_REVIEW_DIFF_WORKFLOW_ID,
  defineWorkflow,
  z,
} from "@ai-projector/core/modules/workflows/index.ts";
import type {
  ReviewDiffOutput,
  ReviewDiffScope,
} from "@ai-projector/core/modules/workspace/index.ts";
import { resolveAgentBackend } from "../agent/index.ts";
import { HttpError } from "../http/index.ts";
import { parseAgentReviewResult, type ReviewFileMeta } from "./builtin-review-parse.ts";

export {
  REVIEW_DIFF_WORKFLOW_TEMPLATE,
  extractReviewJson,
  parseAgentReviewResult,
} from "./builtin-review-parse.ts";

const MAX_REVIEW_DIFF_CHARS = 40_000;
const MAX_UNTRACKED_LIST = 50;

export interface ReviewDiffWorkflowInput {
  scope?: ReviewDiffScope;
  focus?: string;
  backend?: string;
  role?: string;
  router?: string;
}

function isStaged(entry: { index: string; worktree: string }): boolean {
  return entry.index !== " " && entry.index !== "?";
}

function isWorking(entry: { index: string; worktree: string }): boolean {
  return entry.worktree !== " ";
}

function buildReviewTask(params: {
  branch?: string;
  scope: ReviewDiffScope;
  files: ReviewFileMeta[];
  focus?: string;
  sections: string[];
}): string {
  const scopeHint =
    params.scope === "staged"
      ? "Проверь только подготовленные (Staged) изменения."
      : params.scope === "working"
        ? "Проверь только незастейдженные изменения рабочей копии."
        : "Проверь все текущие изменения репозитория (staged и рабочую копию).";

  const fileList = params.files
    .map((file) => {
      const tags = [file.staged ? "staged" : "", file.working ? "working" : ""].filter(Boolean);
      return `- ${file.path} (${tags.join(", ")})`;
    })
    .join("\n");

  const lines: string[] = [
    "Проведи код-ревью текущих изменений проекта.",
    scopeHint,
    "",
    "Правила:",
    "- НЕ изменяй файлы проекта, НЕ делай коммитов и НЕ меняй состояние Git (режим только чтение).",
    "- При необходимости читай полные файлы и соседний код проекта, чтобы проверять типы, контракты и граничные случаи.",
    "- Оставляй только содержательные замечания: баги, логические ошибки, гонки, утечки, нарушения безопасности, контрактов или архитектуры. Не придирайся к мелочам форматирования.",
    "- Номера строк `from` и `to` (включительно, начиная с 1) должны соответствовать новой (текущей) версии файла.",
    "- Поле `staged`: укажи `true`, если замечание относится к staged diff, и `false` для рабочей копии.",
    "- Если существенных проблем нет, верни пустой массив `comments` и краткое резюме в `summary`.",
    "- Пиши замечания и резюме на русском языке, кратко и по делу.",
  ];

  if (params.focus?.trim()) {
    lines.push("", `Дополнительный фокус ревью: ${params.focus.trim()}`);
  }
  if (params.branch) {
    lines.push("", `Текущая ветка: ${params.branch}`);
  }
  if (fileList) {
    lines.push("", `Изменённые файлы:\n${fileList}`);
  }
  if (params.sections.length) {
    lines.push("", ...params.sections);
  }

  lines.push(
    "",
    "В конце ответа верни строго JSON в блоке ```json без лишних комментариев внутри JSON:",
    "```json",
    "{",
    '  "summary": "Краткое резюме ревью (1–3 предложения)",',
    '  "comments": [',
    "    {",
    '      "path": "relative/path/to/file.ts",',
    '      "from": 10,',
    '      "to": 12,',
    '      "staged": false,',
    '      "text": "Описание проблемы и рекомендация по исправлению"',
    "    }",
    "  ]",
    "}",
    "```",
  );

  return lines.join("\n");
}

export const reviewDiffWorkflow = defineWorkflow<ReviewDiffWorkflowInput, ReviewDiffOutput>({
  id: BUILTIN_REVIEW_DIFF_WORKFLOW_ID,
  title: "Ревью изменений агентом",
  description:
    "Собирает текущие изменения Git, запускает агента в режиме анализа и формирует структурированные замечания для вкладки ревью.",
  slot: "review.diff",
  input: z
    .object({
      scope: z.enum(["auto", "staged", "working", "all"]).default("auto").meta({
        title: "Область изменений",
        description:
          "auto — Staged, если есть, иначе рабочая копия; staged — только Staged; working — только рабочая копия; all — и Staged, и рабочая копия.",
      }),
      backend: z.string().default("").meta({ title: "Агент", "x-projector-options": "agent" }),
      role: z
        .string()
        .default("")
        .meta({ title: "Роль агента", "x-projector-options": "chat-role" }),
      router: z.string().default("").meta({
        title: "Маршрутизатор",
        "x-projector-options": "router",
        description: "Явно выбранный агент имеет приоритет над маршрутизатором.",
      }),
      focus: z
        .string()
        .default("")
        .meta({ title: "Фокус ревью", "x-projector-control": "textarea" }),
    })
    .default({
      scope: "auto",
      focus: "",
      backend: "",
      role: "",
      router: "",
    }),
  async run(ctx, rawInput) {
    const input = rawInput ?? {};
    const requestedScope: ReviewDiffScope = input.scope ?? "auto";

    const collected = await ctx.step(
      "collect-git",
      async () => {
        if (!(await ctx.git.available())) {
          throw new HttpError(409, "В этой папке нет Git-репозитория");
        }
        const status = await ctx.git.status();
        if (!status.length) {
          throw new HttpError(409, "Нет изменений для ревью");
        }

        const stagedEntries = status.filter(isStaged);
        const workingEntries = status.filter(isWorking);
        const scope: Exclude<ReviewDiffScope, "auto"> =
          requestedScope === "auto"
            ? stagedEntries.length
              ? "staged"
              : "working"
            : requestedScope;

        if (scope === "staged" && !stagedEntries.length) {
          throw new HttpError(409, "Нет подготовленных (Staged) изменений для ревью");
        }
        if (scope === "working" && !workingEntries.length) {
          throw new HttpError(409, "Нет незастейдженных изменений для ревью");
        }

        const files: ReviewFileMeta[] = [];
        for (const entry of status) {
          const entryStaged = isStaged(entry);
          const entryWorking = isWorking(entry);
          if (scope === "staged" && !entryStaged) continue;
          if (scope === "working" && !entryWorking) continue;
          files.push({
            path: entry.path,
            staged: scope === "working" ? false : entryStaged,
            working: scope === "staged" ? false : entryWorking,
          });
        }

        const branch = await ctx.git.branch();
        const sections: string[] = [];

        if (scope === "staged" || (scope === "all" && stagedEntries.length)) {
          const [stat, diff] = await Promise.all([
            ctx.git.diff({ staged: true, stat: true }),
            ctx.git.diff({ staged: true, maxChars: MAX_REVIEW_DIFF_CHARS }),
          ]);
          if (stat.trim()) sections.push(`Сводка (staged):\n${stat.trim()}`);
          if (diff.trim()) sections.push(`Diff (staged):\n${diff}`);
        }

        if (scope === "working" || (scope === "all" && workingEntries.length)) {
          const [stat, diff] = await Promise.all([
            ctx.git.diff({ staged: false, stat: true }),
            ctx.git.diff({ staged: false, maxChars: MAX_REVIEW_DIFF_CHARS }),
          ]);
          const untracked = workingEntries
            .filter((entry) => entry.index === "?")
            .map((entry) => entry.path);
          if (stat.trim()) sections.push(`Сводка (working):\n${stat.trim()}`);
          if (untracked.length) {
            sections.push(
              `Новые неотслеживаемые файлы:\n${untracked.slice(0, MAX_UNTRACKED_LIST).join("\n")}`,
            );
          }
          if (diff.trim()) sections.push(`Diff (working):\n${diff}`);
        }

        const task = buildReviewTask({
          branch,
          scope,
          files,
          focus: input.focus,
          sections,
        });

        return { scope, files, task };
      },
      { label: "Сбор изменений Git" },
    );

    const explicitBackend = input.backend?.trim() || undefined;
    const explicitRole = input.role?.trim() || undefined;
    const explicitRouter = input.router?.trim() || undefined;
    const resolvedBackend =
      explicitBackend ??
      (!explicitRole && !explicitRouter ? resolveAgentBackend(undefined) : undefined);

    const agentResult = await ctx.agent({
      id: "agent-review",
      label: "Ревью изменений агентом",
      backend: resolvedBackend,
      role: explicitRole,
      router: explicitRouter,
      task: collected.task,
      isolate: false,
      onQuestion: "skip",
    });

    return ctx.step(
      "parse-review",
      () =>
        parseAgentReviewResult(agentResult.result, {
          scope: collected.scope,
          files: collected.files,
          jobId: agentResult.jobId,
          readFile: (path) => ctx.fs.read(path),
        }),
      { label: "Разбор замечаний" },
    );
  },
});
