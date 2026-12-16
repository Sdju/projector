<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiIsland from "../../../common/ui/UiIsland.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiControl, { type UiControlHandle } from "../../../common/ui/UiControl.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import { useIslandMenu } from "../../../common/utilities/island-menu.ts";
import { computed, nextTick, ref, watch } from "vue";
import type { AgentRecentChat, AgentSessionInfo } from "../../agent-core/index.ts";
import { sessionHistory, type HistoryEntry } from "../model/session-history.ts";
import AgentSessionRow from "./AgentSessionRow.vue";

const props = defineProps<{
  native: { sessions: AgentSessionInfo[]; loading: boolean; error: string };
  disabled: boolean;
  /** The native session this chat continues, marked in the list. */
  active?: string;
  /** The agent can rename and pin its sessions. */
  editable?: boolean;
  /** A session can be removed from the list for good. */
  deletable?: boolean;
  /** Chats of the project kept on disk, including closed tabs. */
  recent: { items: AgentRecentChat[]; loading: boolean; error: string };
  agentUnavailable?: (backend: string) => boolean;
}>();

const emit = defineEmits<{
  open: [];
  pick: [id: string];
  change: [id: string, change: { title?: string; pinned?: boolean }];
  remove: [target: string | { chat: string }];
  openRecent: [chat: string, title: string];
}>();

const menu = useIslandMenu({
  anchor: "right",
  initialFocus: ["input[type=search]", "button.item"],
  items: "button.item, button.mini",
});
const { open: shown } = menu;
const search = ref("");
const renaming = ref("");
const draft = ref("");
const confirming = ref("");
const searchInput = ref<UiControlHandle>();

const history = computed<HistoryEntry[]>(() =>
  sessionHistory(props.native.sessions, props.recent.items, props.agentUnavailable),
);
/** Branches of subagents clutter history, so they are folded under their chats until asked for. */
const showBranches = ref(false);
const branchCount = computed(() => history.value.filter((item) => item.parent).length);
const searchActive = computed(() => search.value.trim().length > 0);
const branchesShown = computed(() => showBranches.value || searchActive.value);
const visible = computed(() => {
  const needle = search.value.trim().toLocaleLowerCase();
  return needle
    ? history.value.filter((item) => item.title.toLocaleLowerCase().includes(needle))
    : history.value;
});
/** Rows in display order: a branch follows the chat it was started from, indented by its depth. */
const rows = computed<{ session: HistoryEntry; depth: number }[]>(() => {
  const mains = visible.value.filter((item) => !item.parent);
  if (!branchesShown.value) return mains.map((session) => ({ session, depth: 0 }));
  const children = new Map<string, HistoryEntry[]>();
  for (const session of visible.value) {
    if (!session.parent) continue;
    children.set(session.parent, [...(children.get(session.parent) ?? []), session]);
  }
  const result: { session: HistoryEntry; depth: number }[] = [];
  const seen = new Set<string>();
  const append = (session: HistoryEntry, depth: number) => {
    if (seen.has(session.id)) return;
    seen.add(session.id);
    result.push({ session, depth });
    for (const child of children.get(session.id) ?? []) append(child, depth + 1);
  };
  for (const session of mains) append(session, 0);
  // A branch whose chat the search left out (or an older chat) still shows, marked as a branch.
  for (const session of visible.value) if (session.parent) append(session, 1);
  return result;
});
let renameRow: HTMLElement | undefined;
function startRename(session: AgentSessionInfo, event: MouseEvent) {
  renameRow = (event.currentTarget as HTMLElement).closest<HTMLElement>(".row") ?? undefined;
  renaming.value = session.id;
  draft.value = session.title;
  void nextTick(() =>
    menu.island.value?.querySelector<HTMLElement>('[aria-label="Название чата"]')?.focus(),
  );
}
function finishRename(save: boolean, restoreFocus = false) {
  const row = renameRow;
  renameRow = undefined;
  const id = renaming.value;
  renaming.value = "";
  const title = draft.value.trim();
  if (save && id && title && title !== props.native.sessions.find((item) => item.id === id)?.title)
    emit("change", id, { title });
  if (restoreFocus)
    void nextTick(() => {
      if (!shown.value) return;
      const target = row?.isConnected
        ? row.querySelector<HTMLButtonElement>('.mini[aria-label="Переименовать чат"]')
        : searchInput.value;
      target?.focus();
    });
}
/** A removal cannot be undone: the first click arms the button, the second one deletes. */
function remove(entry: HistoryEntry) {
  if (confirming.value !== entry.id) {
    confirming.value = entry.id;
    return;
  }
  confirming.value = "";
  if (entry.native) emit("remove", entry.id);
  else if (entry.chat) emit("remove", { chat: entry.chat });
  // The row disappears with the focused button: the list keeps the keyboard reachable.
  void nextTick(() => {
    if (!shown.value || menu.island.value?.contains(document.activeElement)) return;
    menu.island.value?.querySelector<HTMLElement>("input[type=search], button.item")?.focus();
  });
}
function pick(entry: HistoryEntry) {
  menu.close();
  // A conversation that already has a tab is opened there; one known only by its session goes on
  // in this chat. The menu does not ask the user to tell these apart.
  if (entry.chat) emit("openRecent", entry.chat, entry.title);
  else emit("pick", entry.id);
}
watch(shown, (open) => {
  if (open) {
    search.value = "";
    emit("open");
  } else {
    renaming.value = "";
    confirming.value = "";
    renameRow = undefined;
  }
});
// Sessions arrive asynchronously on first open. Give the list its initial focus when ready.
watch(
  () => props.native.loading,
  async (loading) => {
    if (loading || !shown.value) return;
    await nextTick();
    if (shown.value && !menu.island.value?.contains(document.activeElement))
      menu.island.value
        ?.querySelector<HTMLElement>(
          menu.compact.value ? "button.item" : "input[type=search], button.item",
        )
        ?.focus();
  },
);
</script>

<template>
  <div :ref="menu.trigger" class="agent-sessions">
    <UiButton
      shape="icon"
      size="sm"
      title="История"
      aria-label="История"
      :aria-expanded="shown"
      :disabled="disabled"
      @click="menu.toggle()"
    >
      <ProjectorIcon name="history" aria-hidden="true" />
    </UiButton>
    <UiIsland :menu="menu" label="История" :width="320">
      <UiControl
        v-if="history.length > 4"
        ref="searchInput"
        v-model="search"
        class="search"
        type="search"
        placeholder="Найти чат"
        aria-label="Найти чат"
      />
      <UiLoader v-if="native.loading && !history.length" class="note" size="sm">Загружаю…</UiLoader>
      <p v-else-if="native.error" class="note error" role="alert">{{ native.error }}</p>
      <p v-else-if="!history.length && !recent.loading" class="note">В истории пока пусто</p>
      <p v-else-if="!visible.length && !recent.loading" class="note">Ничего не найдено</p>
      <p v-else-if="!rows.length && !recent.loading && branchCount && !branchesShown" class="note">
        Основных чатов нет — только ветки субагентов
      </p>
      <AgentSessionRow
        v-for="row in rows"
        :key="row.session.id"
        v-model:draft="draft"
        :session="row.session"
        :depth="row.depth"
        :active="active"
        :editable="editable"
        :deletable="deletable"
        :renaming="renaming === row.session.id"
        :confirming="confirming === row.session.id"
        @pick="pick(row.session)"
        @pin="emit('change', row.session.id, { pinned: !row.session.pinned })"
        @start-rename="startRename(row.session, $event)"
        @finish-rename="finishRename"
        @remove="remove(row.session)"
        @cancel-confirm="confirming = ''"
      />
      <button
        v-if="branchCount"
        type="button"
        class="toggle"
        :aria-expanded="branchesShown"
        :disabled="searchActive"
        :title="
          searchActive
            ? 'Ветки субагентов видны при поиске'
            : branchesShown
              ? 'Свернуть ветки субагентов'
              : 'Развернуть ветки субагентов'
        "
        @click="showBranches = !showBranches"
      >
        <ProjectorIcon name="git-branch" aria-hidden="true" />
        <span v-if="searchActive">Ветки субагентов · {{ branchCount }}</span>
        <span v-else-if="branchesShown">Скрыть ветки субагентов</span>
        <span v-else>Показать ветки субагентов · {{ branchCount }}</span>
      </button>
      <UiLoader v-if="recent.loading && !history.length && !native.loading" class="note" size="sm"
        >Загружаю историю…</UiLoader
      >
      <p v-else-if="recent.error" class="note error" role="alert">{{ recent.error }}</p>
    </UiIsland>
  </div>
</template>

<style scoped>
.agent-sessions {
  position: relative;
}
.note {
  margin: 0;
  padding: 10px 12px;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.note.error {
  color: var(--warn);
}
.search {
  margin: 2px;
  padding: 5px 8px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-md, 6px);
  background: var(--bg);
  color: var(--text);
  font-size: var(--fs-xs);
}
@media (max-width: 700px), (max-width: 1050px) and (max-height: 500px) and (pointer: coarse) {
  :global(.mobile-sheet[aria-label="История"] .search) {
    order: 1;
    position: sticky;
    bottom: 0;
  }
}
.toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 7px 10px;
  border-top: 1px solid var(--line);
  color: var(--faint);
  font-size: var(--fs-2xs);
  text-align: left;
  cursor: pointer;
}
.toggle:hover:not(:disabled) {
  background: var(--bg-4);
  color: var(--text);
}
.toggle:disabled {
  cursor: default;
}
.toggle svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
</style>
