<script setup lang="ts">
import { computed, ref, nextTick, watch, onBeforeUnmount } from "vue";
import {
  guiAgents,
  guiCommand,
  useAgentModes,
  requestChatTab,
  requestJobTab,
} from "../../../../agent/index.ts";
import { useIdeCommands } from "../../../../ide/index.ts";
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import GitSectionHeader from "./GitSectionHeader.vue";
import ContextMenu from "../../../../../common/ui/ContextMenu.vue";
import { copyWithNotice } from "../../../../../common/utilities/notice.ts";
import { useDebounceFn } from "@vueuse/core";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiSidebarSearch from "../../../../../common/ui/UiSidebarSearch.vue";
import { deviceUrl } from "../../../../../common/utilities/device-url.ts";
import { commandArgs, type useCommandScope } from "../../../../../common/utilities/commands.ts";
import { confirmDialog } from "../../../../../common/utilities/dialog.ts";

import { type Tree, keyOf, folderName, label } from "../lib/worktrees.ts";
const props = defineProps<{
  projectId: string;
  revision: number;
  commands: ReturnType<typeof useCommandScope>;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ available: [value: boolean] }>();
const section = ref<HTMLElement>();
const menu = ref<InstanceType<typeof ContextMenu>>();
const selected = ref("");
const searching = ref(false);
const busy = ref(false),
  attention = ref(false);
const rows = ref<Tree[]>([]),
  query = ref(""),
  error = ref("");
watch(
  () => rows.value.length,
  (length) => emit("available", length > 1),
  { immediate: true },
);
const needs = (r: Tree) =>
  !r.external && !r.busy && !r.pinned && (r.issue || !r.linked?.length || !r.path);
const visible = computed(() =>
  rows.value.filter(
    (r) =>
      (!attention.value || needs(r)) &&
      [r.branch, r.path, r.target, ...(r.linked ?? []).map((owner) => owner.title)]
        .join(" ")
        .toLowerCase()
        .includes(query.value.trim().toLowerCase()),
  ),
);
const alerts = computed(() => rows.value.filter(needs).length);
const candidates = computed(() => visible.value.filter((r) => r.clean));
async function request(body?: object) {
  const response = await fetch(
    deviceUrl(
      "/api/agent/worktrees" + (body ? "" : "?projectId=" + encodeURIComponent(props.projectId)),
    ),
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: props.projectId, ...body }),
        }
      : {},
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Не удалось проверить рабочие деревья");
  return result;
}
async function update(action = "list", items: Tree[] = []) {
  if (busy.value) throw new Error("Идёт проверка");
  busy.value = true;
  error.value = "";
  try {
    try {
      for (const item of items)
        await request({
          id: item.id,
          head: item.head,
          target: item.adoptTarget,
          path: item.path,
          action,
        });
    } finally {
      rows.value = await request();
    }
    return rows.value;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    busy.value = false;
  }
}
const commands = props.commands;
const { api } = useIdeCommands();
const { isEnabled } = useAgentModes();
const agents = computed(() => guiAgents().filter((a) => isEnabled(a.program)));
const disposers: (() => void)[] = [];
const register = (command: Parameters<typeof commands.scope.registerCommand>[0]) =>
  disposers.push(commands.scope.registerCommand(command));
onBeforeUnmount(() => disposers.forEach((dispose) => dispose()));
const refresh = () => {
  if (!busy.value) void update().catch(() => {});
};
const schedule = useDebounceFn(refresh, 500);
watch(() => props.revision, schedule);
watch(
  open,
  (value) => {
    if (value) refresh();
  },
  { immediate: false },
);
refresh();
register({
  id: "ide.git.worktrees.owner",
  title: "Открыть связанный чат или задание",
  description: "Показывает владельца копии в редакторе проекта.",
  arguments: { id: "ID копии", owner: "Ключ чата или задания" },
  run(args) {
    const { id, owner } = commandArgs(args);
    const link = rows.value.find((row) => row.id === id)?.linked?.find((o) => o.id === owner);
    if (!link) throw new Error("Связь не найдена");

    if (link.kind === "job") requestJobTab(props.projectId, link.id);
    else if (!requestChatTab(props.projectId, link.id)) throw new Error("Чат недоступен");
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
      { scope: "editor:" + props.projectId },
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

const items = computed(() => {
  const row = rows.value.find((r) => keyOf(r) === selected.value);
  if (!row) return [];
  const key = keyOf(row);
  const { item } = commands;
  const list = (row.linked ?? []).map((owner) => ({
    ...item(
      "ide.git.worktrees.owner",
      { id: row.id, owner: owner.id },
      { label: (owner.kind === "chat" ? "Чат · " : "Задание · ") + owner.title },
    ),
    id: owner.id,
  }));
  if (row.attach)
    for (const agent of agents.value)
      list.push({
        ...item(
          "ide.git.worktrees.chat",
          { id: row.id, program: agent.program },
          { label: "Новый чат · " + agent.title },
        ),
        id: agent.program,
      });
  if (row.path)
    list.push({
      ...item(
        "ide.git.worktrees.copy",
        { key, field: "path" },
        { label: "Копировать путь", separator: !!list.length },
      ),
      id: "path",
    });
  if (row.branch !== "detached HEAD")
    list.push({
      ...item(
        "ide.git.worktrees.copy",
        { key, field: "branch" },
        { label: "Копировать имя ветки" },
      ),
      id: "branch",
    });
  function add(action: string, text: string, separator = false, danger = false) {
    list.push({
      ...item(
        "ide.git.worktrees.manage",
        { action, ids: [keyOf(row!)] },
        { label: text, separator, danger },
      ),
      id: action,
    });
  }
  if (row.adoptTarget) add("adopt", "Подключить → " + row.adoptTarget, true);
  if (row.managed && row.head)
    add(row.pinned ? "unpin" : "pin", row.pinned ? "Открепить" : "Закрепить", true);
  if (row.restore) add("restore", "Вернуть папку");
  if (row.release) add("release", "Оставить только ветку");
  if (row.remove)
    add(
      "remove",
      row.prunable
        ? "Удалить устаревшую запись"
        : row.external
          ? "Удалить рабочую папку"
          : "Удалить ветку и папку",
      !row.release,
      true,
    );
  if (row.clean && !row.remove) add("clean", "Очистить", false, true);
  return list;
});
function context(event: MouseEvent | KeyboardEvent, row: Tree) {
  selected.value = keyOf(row);
  void menu.value?.open(event);
}
function hint(row: Tree) {
  return [
    row.branch + (row.target ? " → " + row.target : ""),
    row.path,
    row.prunable ? "Папка удалена, осталась устаревшая запись Git" : "",
    label(row),
    ...(row.linked ?? []).map((o) => o.title),
    row.dirty ? (row.ignored ? "Есть игнорируемые файлы" : "Есть локальные изменения") : "",
    row.ahead != null ? "Невлитых коммитов · " + row.ahead : "",
  ]
    .filter(Boolean)
    .join("\n");
}
</script>
<template>
  <section v-if="rows.length > 1" ref="section" aria-label="Рабочие деревья">
    <GitSectionHeader
      title="Worktrees"
      command="ide.git.worktrees.toggle"
      :open="open"
      @toggle="commands.run('ide.git.worktrees.toggle')"
    >
      <template #summary>
        <span class="count" v-if="rows.length">{{ rows.length }}</span>
        <span v-if="alerts" class="attention" :title="'Требуют внимания · ' + alerts"
          ><ProjectorIcon name="circle-alert" /> {{ alerts }}</span
        >
      </template>
      <template v-if="open">
        <UiButton
          v-if="alerts || attention"
          size="sm"
          shape="icon"
          :aria-pressed="attention"
          :title="attention ? 'Показать все' : 'Требуют внимания'"
          @click="commands.run('ide.git.worktrees.filter')"
          ><ProjectorIcon name="circle-alert"
        /></UiButton>
        <UiButton
          shape="icon"
          size="sm"
          title="Поиск рабочих деревьев"
          aria-label="Поиск рабочих деревьев"
          :aria-pressed="searching"
          @click="commands.run('ide.git.worktrees.search')"
          ><ProjectorIcon name="search"
        /></UiButton>
        <UiButton
          shape="icon"
          size="sm"
          title="Обновить рабочие деревья"
          aria-label="Обновить рабочие деревья"
          :busy="busy"
          @click="commands.run('ide.git.worktrees.list')"
          ><ProjectorIcon name="refresh-cw"
        /></UiButton>
      </template>
    </GitSectionHeader>
    <template v-if="open">
      <UiSidebarSearch
        v-if="searching"
        v-model="query"
        placeholder="Задача, ветка или путь…"
        @keydown.esc="commands.run('ide.git.worktrees.search')"
      />
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="!visible.length">{{ busy ? "Проверка…" : "Нет совпадений" }}</p>
      <button
        v-for="r in visible"
        :key="keyOf(r)"
        type="button"
        class="tree-row"
        :class="{ stale: r.prunable }"
        :title="hint(r)"
        aria-haspopup="menu"
        @click="context($event, r)"
        @contextmenu.prevent="context($event, r)"
        @keydown.shift.f10.prevent="context($event, r)"
      >
        <ProjectorIcon
          :name="
            r.external === 'Папка проекта'
              ? 'check'
              : r.pinned
                ? 'pin'
                : r.branch === 'detached HEAD'
                  ? 'git-commit'
                  : 'git-branch'
          "
          :class="{ primary: r.external === 'Папка проекта' }"
          aria-hidden="true"
        />
        <span class="u-truncate">{{ r.branch }}</span>
        <span v-if="r.dirty" title="Локальные файлы">●</span>
        <small v-if="r.prunable" class="u-truncate">Нет папки</small>
        <small v-else-if="!r.external" class="u-truncate" :class="{ attention: needs(r) }">{{
          label(r)
        }}</small>
        <small v-else-if="r.branch === 'detached HEAD'" class="u-truncate">{{
          folderName(r)
        }}</small>
      </button>
      <UiButton
        v-if="candidates.length > 1"
        appearance="quiet"
        size="sm"
        :disabled="busy"
        @click="
          commands.run('ide.git.worktrees.manage', {
            action: 'clean',
            ids: candidates.map((r) => r.id),
          })
        "
        >Очистить ({{ candidates.length }})</UiButton
      >
    </template>
    <ContextMenu ref="menu" :items="items" label="Действия с рабочим деревом" />
  </section>
</template>
<style scoped>
.count {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.attention {
  color: var(--warn);
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.attention svg,
.tree-row svg {
  width: 13px;
  height: 13px;
  flex: none;
}
.tree-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 4px var(--sp-3) 4px 24px;
  text-align: left;
  font: var(--fs-xs) var(--mono);
  color: var(--text);
}
.tree-row:hover,
.tree-row:focus-visible {
  background: var(--hover);
}
.tree-row.stale {
  opacity: 0.5;
}
.tree-row.stale:hover,
.tree-row.stale:focus-visible {
  opacity: 0.8;
}
.tree-row svg,
small,
p {
  color: var(--muted);
}
.tree-row .primary {
  color: var(--accent);
}
small {
  margin-left: auto;
  max-width: 45%;
  font: var(--fs-2xs) var(--sans);
}
p {
  padding: 0 var(--sp-3);
  overflow-wrap: anywhere;
}
[role="alert"] {
  color: var(--err);
}
</style>
