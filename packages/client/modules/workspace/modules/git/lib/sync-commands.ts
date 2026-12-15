import type { Ref } from "vue";
import { ref } from "vue";
import type { GitSyncAction } from "@ai-projector/core/modules/workspace/index.ts";
import {
  commandArgs,
  useCommandRegistrar,
  type useCommandScope,
} from "../../../../../common/utilities/commands.ts";
import type { GitBranchesState } from "./git-branches.ts";

export interface SyncCommandContext {
  branches: GitBranchesState;
  commands: ReturnType<typeof useCommandScope>;
  /** Сохраняет открытые файлы перед pull; бросает ошибку при неудаче. */
  prepare: (action: string, paths: string[]) => Promise<void>;
  /** Приводит вкладки в соответствие с файлами после pull. */
  applied: (action: string, paths: string[]) => Promise<void>;
  /** Перечитывает обзор изменений и историю. */
  reload: () => Promise<void>;
  busy: Ref<boolean>;
  /** Короткий итог рядом с элементом, который запустил операцию. */
  notify?: (message: string) => void;
}

/** Команды `ide.git.sync.*`: обмен коммитами с удалённым репозиторием. */
export function registerSyncCommands(ctx: SyncCommandContext) {
  const { branches, busy } = ctx;
  const { state } = branches;
  const register = useCommandRegistrar(ctx.commands.scope);
  const syncing = ref<GitSyncAction | "">("");
  const current = () => state.value.branches.find((branch) => branch.current);
  const selected = (value?: unknown) => {
    const name = commandArgs(value).name;
    return typeof name === "string"
      ? state.value.branches.find((branch) => branch.name === name && branch.kind === "local")
      : current();
  };
  const ready = () => !busy.value && state.value.available;
  const remote = (value?: unknown) => {
    const branch = selected(value);
    return (
      ready() &&
      !!state.value.remotes.length &&
      !!branch &&
      (typeof commandArgs(value).name === "string" || !state.value.detached)
    );
  };
  const help = {
    action: "Действие синхронизации: fetch, pull или push",
    name: "Локальная ветка; по умолчанию текущая",
  };

  async function perform(action: GitSyncAction, name?: string) {
    busy.value = true;
    syncing.value = action;
    try {
      const branch = name
        ? state.value.branches.find((item) => item.name === name && item.kind === "local")
        : current();
      if (!branch) throw new Error("Локальная ветка не найдена");
      if (action === "pull" && branch.current) await ctx.prepare("checkout", []);
      const result = await branches.sync(action, name);
      if (action === "pull" && branch.current) await ctx.applied("checkout", []);
      await ctx.reload();
      ctx.notify?.(result.message);
      return result;
    } finally {
      syncing.value = "";
      busy.value = false;
    }
  }

  register(
    "ide.git.sync.fetch",
    "Получить ссылки из удалённого репозитория",
    "Выполняет fetch --prune для удалённого репозитория выбранной локальной ветки и обновляет список веток и историю.",
    (value) => {
      const name = commandArgs(value).name;
      return perform("fetch", typeof name === "string" ? name : undefined);
    },
    help,
    remote,
  );
  register(
    "ide.git.sync.pull",
    "Стянуть изменения (только fast-forward)",
    "Забирает коммиты upstream выбранной локальной ветки без слияния. Pull текущей ветки сохраняет открытые файлы; остальные ветки обновляются без переключения.",
    (value) => {
      const name = commandArgs(value).name;
      return perform("pull", typeof name === "string" ? name : undefined);
    },
    help,
    (value) => {
      const branch = selected(value);
      return remote(value) && !!branch?.upstream && !branch.gone;
    },
  );
  register(
    "ide.git.sync.push",
    "Отправить коммиты в upstream",
    "Отправляет выбранную локальную ветку. Без upstream публикует её в origin или первый доступный remote и назначает его upstream.",
    (value) => {
      const name = commandArgs(value).name;
      return perform("push", typeof name === "string" ? name : undefined);
    },
    help,
    remote,
  );

  return { perform, syncing };
}
