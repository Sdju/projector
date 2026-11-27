<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, shallowRef, useId, watch } from "vue";
import {
  fileScopeTitle,
  type FileScope,
  type ProjectPath,
} from "@ai-projector/core/modules/workspace/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiActionRow from "../../../common/ui/UiActionRow.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl, { type UiControlHandle } from "../../../common/ui/UiControl.vue";
import UiDialog from "../../../common/ui/UiDialog.vue";
import UiEmpty from "../../../common/ui/UiEmpty.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import { FileIcon, useFileIconTheme } from "../../file-icons/index.ts";
import {
  commandArgs,
  optionalStringArg,
  type useCommandScope,
} from "../../../common/utilities/commands.ts";
import {
  workspaceCapabilities,
  workspaceProfile,
  workspaceRequest,
  workspaceScopeRequest,
} from "../../workspace-api/index.ts";
import { commitFileScope, useRecentFiles } from "../lib/recent-files.ts";
import { filesExcludeRevision } from "../modules/tree/index.ts";
import type { OpenFile } from "../open-file.ts";

const props = defineProps<{
  projectId: string;
  commands: ReturnType<typeof useCommandScope>;
  active?: OpenFile;
  restoring: boolean;
  focusedTreeScope: () => FileScope | undefined;
  mobile: boolean;
  openFile: (
    path: string,
    line: number | undefined,
    column: number | undefined,
    scope: FileScope | undefined,
    beside: boolean,
  ) => Promise<void>;
}>();
const dialog = ref<InstanceType<typeof UiDialog>>();
const input = ref<UiControlHandle>();
const listId = useId();
const session = shallowRef<{ scope?: FileScope; recentScope?: FileScope }>();
const query = ref("");
const parsed = computed(() => {
  const text = query.value.trim();
  const match = /^(.*):([0-9]+):([0-9]+)$/.exec(text) ?? /^(.*):([0-9]+)$/.exec(text);
  const line = Number(match?.[2]);
  const rawColumn = match?.[3] ? Number(match[3]) : undefined;
  const column =
    rawColumn !== undefined && Number.isSafeInteger(rawColumn) && rawColumn > 0
      ? rawColumn
      : undefined;
  return match && Number.isSafeInteger(line) && line > 0
    ? { path: match[1]!.trimEnd(), line, column }
    : { path: text };
});
const search = computed(() => parsed.value.path);
const results = ref<ProjectPath[]>([]);
const { resolver } = useFileIconTheme();
const rows = computed(() =>
  results.value.map((entry) => {
    const separator = entry.path.lastIndexOf("/");
    const name = entry.path.slice(separator + 1);
    return {
      path: entry.path,
      name,
      parent: separator < 0 ? "" : entry.path.slice(0, separator),
      icon: resolver.value.resolve({ ...entry, name }),
    };
  }),
);
const selected = ref(-1);
const loading = ref(false);
const error = ref("");
const truncated = ref(false);
const showingRecent = ref(false);
let queued: { beside: boolean } | undefined;

function currentRevisionScope(): FileScope | undefined {
  const rev = workspaceProfile(props.projectId).providers.files.currentRevision?.();
  if (rev) return { kind: "commit", rev };
}
const recentFiles = useRecentFiles(
  () => props.projectId,
  () => props.active,
  currentRevisionScope,
  () => props.restoring,
);

function close() {
  session.value = undefined;
  dialog.value?.close();
}
function onDialogClose() {
  if (!dialog.value?.element?.open && session.value) session.value = undefined;
}
function show(scope?: FileScope) {
  query.value = "";
  session.value = { scope, recentScope: scope ?? currentRevisionScope() };
  dialog.value?.open();
  if (!props.mobile) input.value?.focus();
}

function choose(index: number, beside: boolean) {
  if (results.value[index])
    props.commands.run("ide.workbench.file.quickOpen.accept", { index, beside });
}

onScopeDispose(
  props.commands.scope.registerCommand({
    id: "ide.workbench.file.quickOpen",
    title: "Быстро открыть файл",
    description:
      "Открывает палитру недавних файлов и поиска по путям проекта. Введите имя или путь:строка, чтобы открыть файл на указанной строке. Ctrl+Enter открывает файл в другом блоке редактора.",
    arguments: { rev: "Коммит для поиска. По умолчанию используется текущий источник файлов." },
    enabled: () => !!dialog.value && !document.querySelector("dialog[open]"),
    run: (value) => {
      const rev = optionalStringArg(commandArgs(value), "rev");
      if (rev) {
        if (!workspaceCapabilities(props.projectId).snapshots)
          throw new Error("Источник не поддерживает снимки");
        show({ kind: "commit", rev });
        return;
      }
      const tree = props.focusedTreeScope();
      const file = props.active;
      const scope =
        tree ?? file?.scope ?? (file?.commit ? { kind: "commit", rev: file.commit } : undefined);
      show(commitFileScope(scope));
    },
  }),
);
onScopeDispose(
  props.commands.scope.registerCommand({
    id: "ide.workbench.file.quickOpen.accept",
    title: "Открыть выбранный файл",
    description:
      "Открывает результат палитры в том же источнике и переходит к строке, указанной в поле поиска.",
    arguments: { index: "Индекс результата с 0", beside: "Открыть в другом блоке редактора" },
    palette: false,
    enabled: () => !!session.value && results.value.length > 0,
    run: (value) => {
      const { index, beside } = commandArgs(value);
      const item = typeof index === "number" && results.value[index];
      if (!item) throw new Error("Выберите файл из списка");
      const { line, column } = parsed.value;
      const scope = session.value?.scope;
      close();
      return props.openFile(item.path, line, column, scope, beside === true && !props.mobile);
    },
  }),
);
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const count = results.value.length;
    if (!count) return;
    selected.value = (selected.value + (event.key === "ArrowDown" ? 1 : -1) + count) % count;
    void nextTick(() =>
      dialog.value?.element
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" }),
    );
  } else if (event.key === "Enter" && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    const beside = !props.mobile && (event.ctrlKey || event.metaKey);
    if (loading.value) queued = { beside };
    else choose(selected.value, beside);
  }
}

watch(
  [session, search, filesExcludeRevision],
  ([opened, path], _old, onCleanup) => {
    queued = undefined;
    results.value = [];
    selected.value = -1;
    error.value = "";
    truncated.value = false;
    showingRecent.value = false;
    loading.value = !!opened;
    if (!opened) return;
    const abort = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const recent = path ? [] : recentFiles(opened.recentScope);
          const params = {
            q: path,
            filesOnly: "true",
            ...(recent.length ? { recent: JSON.stringify(recent) } : {}),
          };
          const found = opened.scope
            ? await workspaceScopeRequest(
                props.projectId,
                opened.scope,
                "paths",
                params,
                abort.signal,
              )
            : await workspaceRequest(props.projectId, "paths", params, abort.signal);
          if (abort.signal.aborted) return;
          results.value = found.paths;
          selected.value = found.paths.length ? 0 : -1;
          showingRecent.value = !path && found.paths.some((item) => recent.includes(item.path));
          truncated.value = !!found.truncated;
          if (queued) choose(selected.value, queued.beside);
        } catch (value) {
          if (!abort.signal.aborted)
            error.value = value instanceof Error ? value.message : "Ошибка поиска";
        } finally {
          if (!abort.signal.aborted) loading.value = false;
        }
      },
      path ? 100 : 0,
    );
    onCleanup(() => {
      clearTimeout(timer);
      abort.abort();
    });
  },
  { flush: "sync" },
);

watch(() => props.projectId, close);
</script>

<template>
  <UiDialog
    ref="dialog"
    align="top"
    width="660px"
    label="Быстро открыть файл"
    dismiss-on-backdrop
    @cancel.prevent="close"
    @close="onDialogClose"
  >
    <UiInline class="search" :gap="2" justify="normal">
      <ProjectorIcon name="search" aria-hidden="true" />
      <UiControl
        ref="input"
        v-model="query"
        role="combobox"
        aria-label="Найти файл"
        aria-autocomplete="list"
        :aria-expanded="!!results.length"
        :aria-controls="listId"
        :aria-activedescendant="selected >= 0 ? `${listId}-${selected}` : undefined"
        placeholder="Имя файла или путь:строка"
        autocomplete="off"
        spellcheck="false"
        :autofocus="!mobile"
        @keydown="keydown"
      />
      <UiButton
        shape="icon"
        size="sm"
        aria-label="Закрыть поиск файлов"
        title="Закрыть (Esc)"
        :autofocus="mobile"
        @click="close"
      >
        <ProjectorIcon name="x" aria-hidden="true" />
      </UiButton>
    </UiInline>
    <UiInline v-if="showingRecent || session?.scope" class="context" justify="between" :gap="2">
      <span>{{ showingRecent ? "Недавние файлы" : "" }}</span>
      <span v-if="session?.scope">{{ fileScopeTitle(session.scope) }}</span>
    </UiInline>
    <ul :id="listId" role="listbox" aria-label="Файлы проекта" :aria-busy="loading">
      <li
        v-for="(item, index) in rows"
        :id="`${listId}-${index}`"
        :key="item.path"
        role="option"
        :aria-selected="selected === index"
        :class="{ selected: selected === index }"
        @pointermove="selected = index"
      >
        <UiActionRow
          interaction="selection"
          tabindex="-1"
          :title="item.path"
          @mousedown.prevent
          @click="choose(index, !mobile && ($event.ctrlKey || $event.metaKey))"
        >
          <FileIcon :icon="item.icon" />
          <span class="file">
            <span>{{ item.name }}</span>
            <small v-if="item.parent">{{ item.parent }}</small>
          </span>
        </UiActionRow>
      </li>
    </ul>
    <UiEmpty v-if="loading || error || !results.length" role="status">
      {{ loading ? "Ищу файлы…" : error || "Файлы не найдены" }}
    </UiEmpty>
    <p v-if="truncated" class="context" role="status">Источник вернул часть путей.</p>
    <footer v-if="!mobile">
      ↑ ↓ выбрать · Enter открыть · Ctrl+Enter открыть в другом блоке · Esc закрыть
    </footer>
  </UiDialog>
</template>

<style scoped>
.search {
  padding: var(--sp-1) var(--sp-2);
  border: 1px solid var(--focus);
  border-radius: var(--r-sm);
}
.search input {
  flex: 1;
  min-width: 0;
  padding: var(--sp-2) 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text);
  font-size: var(--fs-sm);
}
.search > svg {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--muted);
}
ul {
  list-style: none;
  margin: var(--sp-2) 0 0;
  padding: 0;
  overflow: auto;
  max-height: min(440px, max(90px, calc(100dvh - 210px)));
}
li {
  border-radius: var(--r-sm);
}
li.selected {
  background: var(--active);
  outline: 1px solid color-mix(in srgb, var(--focus) 45%, transparent);
  outline-offset: -1px;
}
.file {
  display: grid;
  min-width: 0;
  gap: 2px;
  font-size: var(--fs-sm);
}
.file > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small,
.context,
footer {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.context,
footer {
  padding: var(--sp-2) var(--sp-2) var(--sp-1);
  margin: 0;
}
footer {
  border-top: 1px solid var(--line);
}
@media (max-width: 700px) {
  .search input {
    font-size: 16px;
  }
  li button {
    min-height: 44px;
  }
}
</style>
