import type { Ref } from "vue";
import { commandArgs, type useCommandScope } from "../../../../../common/utilities/commands.ts";
import type { GitOverviewState } from "./git-overview.ts";

export interface GitPanelCommandContext {
  commands: ReturnType<typeof useCommandScope>;
  overview: GitOverviewState;
  writable: boolean;
  busy: Ref<boolean>;
  collapsedGroups: Ref<Set<string>>;
  historyOpen: Ref<boolean>;
  historyHeight: Ref<number | undefined>;
  treesOpen: Ref<boolean>;
  treesHeight: Ref<number | undefined>;
  invalidate: () => void;
  applied: (action: string, paths: string[]) => Promise<void>;
}

/** Команды панели Git: группы изменений, размеры зон, инициализация и обновление. */
export function registerGitPanelCommands(ctx: GitPanelCommandContext) {
  const { commands, overview, writable, busy, collapsedGroups } = ctx;
  const { git, loading, load } = overview;

  commands.scope.registerCommand({
    id: "ide.git.group.toggle",
    enabled: () => writable,
    title: "Свернуть или развернуть блок изменений",
    description: "Сворачивает блок Staged или Changed в панели Git.",
    arguments: { staged: "true — блок Staged, false — блок Changed" },
    run: (value) => {
      const args = commandArgs(value);
      if (typeof args.staged !== "boolean") throw new Error("staged должен быть boolean");
      const key = args.staged ? "staged" : "changed";
      if (collapsedGroups.value.has(key)) collapsedGroups.value.delete(key);
      else collapsedGroups.value.add(key);
    },
  });
  commands.scope.registerCommand({
    id: "ide.git.worktrees.resize",
    title: "Изменить высоту рабочих деревьев",
    description: "Задаёт высоту Worktrees или возвращает размер по содержимому.",
    enabled: () => writable,
    arguments: { height: "Высота в пикселях от 120" },
    run(value) {
      const { height } = commandArgs(value);
      if (
        height !== undefined &&
        (typeof height !== "number" || !Number.isFinite(height) || height < 120)
      )
        throw new Error("Укажите высоту от 120 пикселей");
      ctx.treesHeight.value = height;
      if (height !== undefined) ctx.treesOpen.value = true;
    },
  });
  commands.scope.registerCommand({
    id: "ide.git.history.resize",
    enabled: () => writable,
    title: "Изменить высоту истории Git",
    description:
      "Задаёт высоту блока History в пикселях; без height возвращает размер по содержимому.",
    arguments: { height: "Высота в пикселях; не меньше 120" },
    run: (value) => {
      const { height } = commandArgs(value);
      if (height !== undefined && (typeof height !== "number" || !(height >= 120)))
        throw new Error("height должен быть числом не меньше 120");
      ctx.historyHeight.value = height as number | undefined;
      if (height !== undefined) ctx.historyOpen.value = true;
    },
  });
  commands.scope.registerCommand({
    id: "ide.git.init",
    title: "Инициализировать Git-репозиторий",
    description: "Создаёт Git-репозиторий в корне проекта и обновляет панель Git.",
    enabled: () => writable && !busy.value && !git.value.available && !loading.value,
    run: async () => {
      busy.value = true;
      try {
        ctx.invalidate();
        await overview.initialize();
        await ctx.applied("init", []);
      } finally {
        busy.value = false;
      }
    },
  });
  commands.scope.registerCommand({
    id: "ide.git.refresh",
    title: "Обновить Git",
    run: load,
    enabled: () => !busy.value,
  });
}
