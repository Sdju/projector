import { nextTick, onBeforeUnmount, type ComputedRef, type Ref } from "vue";
import { guiCommand, requestChatTab, requestJobTab } from "../../../../agent/index.ts";
import { useIdeCommands } from "../../../../ide/index.ts";
import { copyWithNotice } from "../../../../../common/utilities/notice.ts";
import { commandArgs, type useCommandScope } from "../../../../../common/utilities/commands.ts";
import { confirmDialog } from "../../../../../common/utilities/dialog.ts";
import { type Tree, keyOf } from "./worktrees.ts";

export interface WorktreeCommandContext {
  projectId: string;
  commands: ReturnType<typeof useCommandScope>;
  open: Ref<boolean>;
  rows: Ref<Tree[]>;
  busy: Ref<boolean>;
  searching: Ref<boolean>;
  attention: Ref<boolean>;
  query: Ref<string>;
  section: Ref<HTMLElement | undefined>;
  agents: ComputedRef<readonly { program: string; title: string }[]>;
  update: (action?: string, items?: Tree[]) => Promise<Tree[]>;
}

/** Команды обзора рабочих деревьев: владельцы, чат, действия, копирование и поиск. */
export function registerWorktreeCommands(ctx: WorktreeCommandContext) {
  const { projectId, commands, open, rows, searching, attention, query, section, agents, update } =
    ctx;
  const disposers: (() => void)[] = [];
  const register = (command: Parameters<typeof commands.scope.registerCommand>[0]) =>
    disposers.push(commands.scope.registerCommand(command));
  onBeforeUnmount(() => disposers.forEach((dispose) => dispose()));
  const { api } = useIdeCommands();
  register({
    id: "ide.git.worktrees.owner",
    title: "Открыть связанный чат или задание",
    description: "Показывает владельца копии в редакторе проекта.",
    arguments: { id: "ID копии", owner: "Ключ чата или задания" },
    run(args) {
      const { id, owner } = commandArgs(args);
      const link = rows.value.find((row) => row.id === id)?.linked?.find((o) => o.id === owner);
      if (!link) throw new Error("Связь не найдена");

      if (link.kind === "job") requestJobTab(projectId, link.id);
      else if (!requestChatTab(projectId, link.id)) throw new Error("Чат недоступен");
    },
  });
  register({
    id: "ide.git.worktrees.chat",
    title: "Начать чат в рабочей копии",
    description:
      "Открывает пустой чат выбранного агента в свободной копии. Привязка сохраняется с первым сообщением.",
    arguments: { id: "ID рабочей копии", program: "Программа агента" },
    async run(args) {
      const { id, program } = commandArgs(args);
      const agent = agents.value.find((a) => a.program === program);
      if (!agent) throw new Error("Выберите доступного агента");
      const item = (await update()).find((row) => row.id === id);
      if (!item?.attach) throw new Error("Копия недоступна или уже занята");

      await api.executeCommand(
        guiCommand(agent.program),
        { worktree: item.id },
        { scope: "editor:" + projectId },
      );
    },
  });
  register({
    id: "ide.git.worktrees.toggle",
    title: "Рабочие деревья",
    description: "Открыть или закрыть обзор рабочих деревьев Git.",
    run: () => {
      open.value = !open.value;
    },
  });
  register({
    id: "ide.git.worktrees.list",
    title: "Обновить рабочие деревья",
    description: "Сверить рабочие деревья, оставшиеся ветки, чаты и задания проекта.",
    run: () => update(),
  });
  register({
    id: "ide.git.worktrees.filter",
    title: "Требуют внимания",
    description: "Переключить фильтр забытых копий и веток.",
    run: () => {
      attention.value = !attention.value;
      open.value = true;
    },
  });
  register({
    id: "ide.git.worktrees.manage",
    title: "Управление рабочими деревьями",
    description: "Закрепить, открепить, удалить, освободить папку или очистить проверенные ветки.",
    arguments: {
      action: "adopt, restore, pin, unpin, remove, release или clean",
      ids: "Массив идентификаторов копий или путей внешних деревьев из обзора",
    },
    run: async (args) => {
      const { action, ids } = commandArgs(args);
      if (
        typeof action !== "string" ||
        !["adopt", "restore", "pin", "unpin", "remove", "release", "clean"].includes(action) ||
        !Array.isArray(ids) ||
        !ids.length
      )
        throw new Error("Укажите действие и копии");
      const items = rows.value.filter(
        (r) =>
          (action === "remove" ? r.remove : r.managed || (action === "adopt" && r.adoptTarget)) &&
          ids.includes(keyOf(r)),
      );
      if (items.length !== ids.length) throw new Error("Обновите обзор");
      if (
        action === "adopt" &&
        !(await confirmDialog({
          title: "Подключить и закрепить копию?",
          message: "Целевая ветка для последующего слияния будет установлена вручную.",
          items: items.map((r) => `${r.branch} → ${r.adoptTarget}`),
          confirmLabel: "Подключить",
        }))
      )
        return;
      if (
        action === "remove" &&
        !items.every((r) => r.prunable) &&
        !(await confirmDialog({
          title: items.some((r) => !r.external)
            ? "Удалить рабочее дерево и его ветку?"
            : "Удалить рабочее дерево?",
          message: items.some((r) => !r.external)
            ? "Локальные файлы и невлитые коммиты будут удалены без возможности восстановления."
            : "Папка и локальные файлы будут удалены. Ветка сохранится.",
          items: items.map((r) => `${r.branch} — ${r.path}`),
          confirmLabel: "Удалить",
          tone: "danger",
        }))
      )
        return;
      if (
        ["clean", "release"].includes(action) &&
        !(await confirmDialog({
          title:
            action === "clean"
              ? "Удалить локальные ветки и их рабочие папки?"
              : "Удалить папки и закрепить ветки?",
          message: "Убедитесь, что папки не используются терминалами или внешними процессами.",
          items: items.map((r) => `${r.branch} — ${r.path}`),
          confirmLabel: "Удалить",
          tone: "danger",
        }))
      )
        return;
      return update(action, items);
    },
  });
  register({
    id: "ide.git.worktrees.copy",
    title: "Скопировать путь или ветку",
    description: "Копирует путь рабочей папки или название ветки в буфер обмена.",
    arguments: { key: "ID или путь дерева", field: "path или branch" },
    run(args) {
      const { key, field } = commandArgs(args);
      const row = rows.value.find((r) => keyOf(r) === key);
      if (!row || !(field === "path" || field === "branch") || !row[field])
        throw new Error("Выберите рабочее дерево");
      return copyWithNotice(null, row[field], "Скопировано");
    },
  });
  register({
    id: "ide.git.worktrees.search",
    title: "Поиск рабочих деревьев",
    description: "Открыть поиск по задаче, ветке и пути или сбросить его.",
    async run() {
      searching.value = !searching.value;
      open.value = true;
      query.value = "";
      await nextTick();
      if (searching.value) section.value?.querySelector("input")?.focus();
    },
  });
}
