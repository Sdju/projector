import { computed, type Ref } from "vue";
import type { GitOverview } from "@ai-projector/core/modules/workspace/index.ts";
import { commandArgs, type useCommandScope } from "../../../../../common/utilities/commands.ts";
import { confirmDialog } from "../../../../../common/utilities/dialog.ts";
import type { GitOverviewState } from "./git-overview.ts";

export interface ChangeCommandContext {
  commands: ReturnType<typeof useCommandScope>;
  overview: GitOverviewState;
  /** Строка под курсором: путь и список (Staged или Changed). */
  target: Ref<{ path: string; staged: boolean }>;
  busy: Ref<boolean>;
  /** Сохраняет открытые файлы и ждёт записи перед изменением Git; бросает ошибку при неудаче. */
  prepare: (action: string, paths: string[]) => Promise<void>;
  /** Сбрасывает незавершённое открытие файла: ответ Git устарел для него. */
  invalidate: () => void;
  /** Приводит вкладки и дерево в соответствие с новым состоянием Git. */
  applied: (action: string, paths: string[]) => Promise<void>;
  open: (path: string, staged: boolean | undefined, pinned: boolean) => void;
  /** Показывает путь в дереве файлов проекта, раскрывая родительские каталоги. */
  reveal: (path: string) => void;
}

/** Команды над изменениями рабочей папки: открыть diff или файл, Staged, Unstaged и откат. */
export function registerChangeCommands(ctx: ChangeCommandContext) {
  const { commands: gitCommands, target: gitTarget, busy: gitBusy } = ctx;
  const { git } = ctx.overview;
  const stagedChanges = computed(() =>
    git.value.changes.filter((change) => change.index !== " " && change.index !== "?"),
  );
  const workingChanges = computed(() =>
    git.value.changes.filter((change) => change.worktree !== " "),
  );
  function gitArgs(value?: unknown) {
    const args = commandArgs(value);
    if (args.path !== undefined && typeof args.path !== "string")
      throw new Error("path должен быть строкой");
    if (args.staged !== undefined && typeof args.staged !== "boolean")
      throw new Error("staged должен быть boolean");
    return {
      path: (args.path as string | undefined) ?? gitTarget.value.path,
      staged: (args.staged as boolean | undefined) ?? gitTarget.value.staged,
      confirm: args.confirm === true,
      pinned: args.pinned === true,
    };
  }
  function gitChange(value?: unknown) {
    return git.value.changes.find((change) => change.path === gitArgs(value).path);
  }
  function gitSelection(value: unknown, staged: boolean) {
    const { path } = gitArgs(value);
    return (staged ? stagedChanges.value : workingChanges.value).filter(
      (change) => !path || change.path === path || change.path.startsWith(`${path}/`),
    );
  }
  const hasConflict = (change: GitOverview["changes"][number]) =>
    change.index === "U" ||
    change.worktree === "U" ||
    ["AA", "DD"].includes(change.index + change.worktree);
  for (const [action, title] of [
    ["openDiff", "Открыть изменения"],
    ["openFile", "Открыть файл"],
    ["stage", "Отметить Staged"],
    ["unstage", "Убрать из Staged"],
    ["discard", "Откатить рабочие изменения…"],
  ] as const) {
    gitCommands.scope.registerCommand({
      id: `ide.git.${action}`,
      title,
      enabled: (value) => {
        if (gitBusy.value) return false;
        if (action === "stage" || action === "unstage" || action === "discard") {
          const selection = gitSelection(value, action === "unstage");
          return (
            !!selection.length &&
            (action === "stage" || selection.every((change) => !hasConflict(change)))
          );
        }
        const change = gitChange(value);
        if (!change) return false;
        if (action === "openFile")
          return change.worktree !== "D" && !(change.index === "D" && change.worktree === " ");
        if (action === "openDiff")
          return (
            !hasConflict(change) &&
            (gitArgs(value).staged ? ![" ", "?"].includes(change.index) : change.worktree !== " ")
          );
        return change.worktree !== " " && !hasConflict(change);
      },
      run: async (value) => {
        const { path, staged, confirm, pinned } = gitArgs(value);
        if (action === "openFile" || action === "openDiff")
          return ctx.open(path, action === "openDiff" ? staged : undefined, pinned);
        const selection = gitSelection(value, action === "unstage");
        const paths = selection.map((change) => change.path);
        if (
          action === "discard" &&
          !confirm &&
          !(await confirmDialog({
            title:
              paths.length > 1
                ? `Откатить рабочие изменения (${paths.length})?`
                : selection[0]?.index === "?"
                  ? "Убрать новый файл?"
                  : "Откатить рабочие изменения?",
            message:
              paths.length > 1
                ? `Новые файлы${path ? ` в ${path}` : ""} будут перемещены в .projector-trash, несохранённые черновики удалены.`
                : selection[0]?.index === "?"
                  ? `Файл ${paths[0]} будет перемещён в .projector-trash.`
                  : `Изменения в ${paths[0]} будут сброшены до подготовленной версии, несохранённый черновик тоже будет удалён.`,
            items: paths.length > 1 ? paths : undefined,
            confirmLabel: selection[0]?.index === "?" && paths.length === 1 ? "Убрать" : "Откатить",
            tone: "danger",
          }))
        )
          return;
        gitBusy.value = true;
        try {
          await ctx.prepare(action, paths);
          ctx.invalidate();
          await ctx.overview.mutate(action, paths);
          await ctx.applied(action, paths);
        } finally {
          gitBusy.value = false;
        }
      },
    });
  }
  gitCommands.scope.registerCommand({
    id: "ide.git.reveal",
    title: "Показать в проекте",
    description:
      "Открывает боковую панель «Файлы» и показывает в дереве проекта файл или папку из списка изменений Git, раскрывая родительские каталоги.",
    arguments: {
      path: "Путь записи внутри проекта; без аргумента — запись из контекстного меню",
    },
    enabled: (value) => !gitBusy.value && !!gitArgs(value).path,
    run: (value) => ctx.reveal(gitArgs(value).path),
  });
  return { gitChange, stagedChanges, workingChanges };
}
