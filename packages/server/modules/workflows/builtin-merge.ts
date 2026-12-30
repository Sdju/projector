import {
  defineWorkflow,
  type WorkflowContext,
  type WorkflowAgentResult,
} from "@ai-projector/core/modules/workflows/index.ts";
import { resolveAgentBackend, unresolvedPaths, type MergeInput } from "../agent/index.ts";
import { extractReviewJson } from "./builtin-review-parse.ts";

function brief(value: unknown) {
  if (typeof value !== "string" || /diff --git|@@ |^([+-]{3} |[+-] )/m.test(value)) return "";
  const line = value.trim().replace(/\s+/g, " ");
  return line.length > 300 ? line.slice(0, 299) + "…" : line;
}

async function resolveConflicts(ctx: WorkflowContext, data: MergeInput) {
  const task = [
    "Разреши конфликты Git в текущей проверочной копии. Сохрани намерения обеих веток. Найди конфликтующие пути через git diff --name-only --diff-filter=U.",
    "Подготовь исправленные файлы через git add. Не делай commit, push, checkout, не меняй другие рабочие копии.",
    `Проверь весь git diff --cached относительно ${data.target.sha}, включая дубли и совместимость интерфейсов.`,
    'Если намерения несовместимы и нужен выбор пользователя, оставь спорные места нерешёнными и верни только JSON {"question":"один конкретный вопрос с вариантами и последствиями"}.',
    'Иначе верни только JSON {"decision":"что сохранил из каждой ветки и почему","checks":"что проверил и с каким результатом","risk":"что может пойти не так или не проверено"}. По одному короткому предложению на русском, без кода, diff и перечисления файлов.',
  ].join("\n");
  let continuation: { continueJobId: string; task: string } | undefined;
  for (let round = 0; ; round++) {
    const result: WorkflowAgentResult = await ctx.agent({
      id: round ? `resolve-${round}` : "resolve",
      label: "Разрешение конфликтов",
      backend: resolveAgentBackend(undefined),
      isolate: false,
      task,
      ...continuation,
    });
    const response = extractReviewJson(result.result) as Record<string, unknown> | null;
    const question = brief(response?.question);
    if (!question) {
      const decision = brief(response?.decision);
      if (!decision)
        return "Агент не предоставил краткий отчёт. Проверьте результат перед применением.";
      return [
        "Решение агента: " + decision,
        "Проверки агента: " + (brief(response?.checks) || "не указаны"),
        "Риски: " + (brief(response?.risk) || "не указаны"),
      ].join("\n");
    }
    const answer = await ctx.ask({ label: "Выбор при слиянии", prompt: question });
    continuation = {
      continueJobId: result.jobId,
      task: task + "\nОтвет пользователя на вопрос «" + question + "»: " + answer,
    };
  }
}

export const mergeWorkflow = defineWorkflow({
  id: "builtin/merge-worktree",
  title: "Слияние рабочей копии",
  slot: "git.mergeWorktree",
  description: "При конфликте предлагает исправить файлы вручную или поручить их агенту.",
  async run(ctx, data: MergeInput) {
    const { conflicts, source, target } = data;
    if (!conflicts.length) return { status: "ready" };
    const summary =
      (data.resumed ? "Продолжение в сохранённой копии.\n" : "") +
      `${source.branch} → ${target.branch}\nФайлов с конфликтами: ${conflicts.length}`;
    const choice = await ctx.ask({
      id: "resolution",
      label: "Конфликты слияния",
      prompt: summary + "\nПроверочная копия: " + ctx.cwd,
      options: [
        { id: "manual", label: "Исправить вручную" },
        { id: "agent", label: "Поручить агенту" },
        { id: "cancel", label: "Отменить слияние" },
      ],
    });
    const cancelled = { status: "blocked", message: "Слияние отменено" };
    if (choice === "agent") {
      const report = await resolveConflicts(ctx, data);
      if (!(await unresolvedPaths(ctx.cwd!)).length) return { status: "ready", report };
    } else if (choice !== "manual") return cancelled;
    const done = await ctx.confirm(
      `Исправьте конфликты в ${ctx.cwd} и выполните git add. Перейти к проверке?`,
      { id: "manual", label: "Ручное исправление" },
    );
    if (!done) return cancelled;
    return { status: "ready" };
  },
});

export const mergeTemplate = `import { defineWorkflow } from "@ai-projector/workflow-api";

export default defineWorkflow({
  id: "custom/merge-worktree",
  title: "Проверка слияния",
  slot: "git.mergeWorktree",
  async run(ctx, input) {
    if (input.conflicts.length) {
      const done = await ctx.confirm("Исправьте конфликты в " + ctx.cwd + " и выполните git add. Проверить результат?");
      if (!done) return { status: "blocked", message: "Слияние отменено" };
    }
    // Добавьте проверки проекта через ctx.shell. Не выполняйте commit или merge.
    return { status: "ready" };
  },
});
`;
