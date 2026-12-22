<script setup lang="ts">
import { UiPanel } from "../../ui/UiPanel/index.ts";
import { UiToolbar } from "../../ui/UiToolbar/index.ts";
import { computed, nextTick, onMounted, ref } from "vue";
import { copyWithNotice } from "../../ui/runtime/index.ts";
import { workspaceSiteUrl } from "../../workspace-api/index.ts";
import { shortRevision } from "@ai-projector/core/modules/workspace/index.ts";
import { useTabHost, useWorkspaceTabs, workspaceTabView } from "../lib/tab-views.ts";
import { isCsv, isEditable, isHtml, isLiveFile, isMarkdown, type OpenFile } from "../open-file.ts";
import { TabReadoutScope } from "../../ui/TabReadoutScope/index.ts";
import {
  ArchiveViewer,
  CodeViewer,
  CsvViewer,
  EditorStatusLine,
  HtmlViewer,
  ImageViewport,
  MarkdownViewer,
  SvgViewer,
  provideEditorStatus,
  provideEditorTopbar,
} from "../modules/viewers/index.ts";
import { isTrajectoryFilePath, TrajectoryDocumentView } from "../../agent-trajectory/index.ts";

/** Содержимое одной вкладки файла: верхняя панель (путь и действия редактора), ошибка сохранения и подходящий просмотрщик. */
const props = defineProps<{ file: OpenFile; projectId: string; revision: number }>();
const emit = defineEmits<{
  change: [draft: string];
  save: [];
  mode: [mode: "document" | "source"];
  open: [path: string];
  reload: [];
  keep: [];
}>();
const tabs = useWorkspaceTabs();
const host = useTabHost();
provideEditorStatus();
const topbarActions = provideEditorTopbar();
/** В шаблоне ref верхнего уровня разворачивается, поэтому значение задаётся здесь. */
const setTopbarActions = (el: unknown) => {
  topbarActions.value = el as HTMLElement | null;
};
const siteUrl = computed(() =>
  isLiveFile(props.file) ? workspaceSiteUrl(props.projectId, props.file.path) : "",
);
/** A snapshot has no live site URL and no archive unpacker; say so instead of showing a stale view. */
const snapshotLimit = computed(() => {
  if (isLiveFile(props.file) || props.file.virtual || props.file.image) return "";
  if (/\.html?$/i.test(props.file.path))
    return "HTML из снимка открыт как код: встроенный просмотр страницы доступен только для рабочей копии";
  if (/\.(?:tar|tgz|gz|gzip|bz2|tbz2?|xz|txz|zip)$/i.test(props.file.path))
    return "Архив из снимка не распаковывается: показано только содержимое файла";
  return "";
});
const view = computed(() => workspaceTabView(tabs.views, props.file));
const subtitle = computed(() =>
  props.file.virtual ? tabs.types.get(props.file.virtual)?.subtitle : undefined,
);
/** A trajectory document is shown by its own viewer, not by the code editor. */
const trajectoryFile = computed(
  () =>
    !props.file.virtual &&
    !props.file.binary &&
    props.file.original === undefined &&
    isTrajectoryFilePath(props.file.path),
);
/** Текстовый файл: у него есть строка состояния с позицией, языком и переводом строк. */
const hasStatusLine = computed(
  () =>
    !trajectoryFile.value &&
    !props.file.virtual &&
    !props.file.binary &&
    !props.file.image &&
    !props.file.archive,
);
const body = ref<HTMLElement>();
const scrollKey = () => {
  if (isMarkdown(props.file)) return props.file.markdownMode ?? "document";
  if (isCsv(props.file)) return props.file.csvMode ?? "table";
  return "file";
};
function captureScroll() {
  if (!body.value) return;
  const elements = [body.value, ...body.value.querySelectorAll<HTMLElement>("*")];
  props.file.scroll ??= {};
  props.file.scroll[scrollKey()] = elements
    .map((element, index) => ({ element, index }))
    .filter(({ element }) => element.scrollTop || element.scrollLeft)
    .map(({ element, index }) => ({ index, top: element.scrollTop, left: element.scrollLeft }));
}
function restoreScroll() {
  void nextTick(() => {
    if (!body.value) return;
    const positions = props.file.scroll?.[scrollKey()];
    if (!positions?.length) return;
    const elements = [body.value, ...body.value.querySelectorAll<HTMLElement>("*")];
    for (const position of positions) {
      const element = elements[position.index];
      if (!element) continue;
      element.scrollTop = position.top;
      element.scrollLeft = position.left;
    }
  });
}
onMounted(restoreScroll);
async function copyPath(event: MouseEvent) {
  await copyWithNotice(
    event.currentTarget as Element,
    props.file.path,
    "Путь скопирован",
    "Не удалось скопировать путь",
  );
}
</script>

<template>
  <UiPanel as="div" sizing="flex" class="file-panel">
    <div class="topbar">
      <button
        type="button"
        class="topbar-path u-truncate"
        title="Копировать путь"
        @click="copyPath"
      >
        {{ file.path }}
      </button>
      <span v-if="subtitle" class="topbar-note">{{ subtitle }}</span>
      <span v-if="file.external || file.readonly" class="topbar-note">только просмотр</span>
      <div :ref="setTopbarActions" class="topbar-actions" />
    </div>
    <p v-if="snapshotLimit" class="file-note">{{ snapshotLimit }}</p>
    <p v-if="file.saveError && !isMarkdown(file) && !isCsv(file)" class="file-error" role="alert">
      {{ file.saveError }}
    </p>
    <UiToolbar v-if="file.conflict" class="file-conflict" role="alert" wrap text="xs">
      <span>
        {{
          file.conflict.error
            ? `Файл недоступен на диске: ${file.conflict.error}`
            : "Файл изменён на диске, а во вкладке есть несохранённые правки"
        }}
      </span>
      <button type="button" @click="emit('reload')">
        {{ file.conflict.error ? "Проверить снова" : "Загрузить с диска" }}
      </button>
      <button v-if="file.conflict.disk !== undefined" type="button" @click="emit('keep')">
        Оставить мою версию
      </button>
    </UiToolbar>
    <div
      ref="body"
      class="panel-body"
      :data-own-keys="view?.ownKeys || undefined"
      @scroll.capture="captureScroll"
    >
      <TabReadoutScope v-if="view" :tab-key="file.key">
        <component :is="view.component" v-bind="view.props?.(file, host)" />
      </TabReadoutScope>
      <p v-else-if="file.virtual?.startsWith('plugin:')" class="file-note" role="status">
        Плагин вкладки недоступен: он выключен, удалён или требует повторного доверия. Вкладку можно
        закрыть.
      </p>
      <p v-else-if="file.binary && !file.image" class="file-error">
        Бинарный файл · {{ file.size }} байт
      </p>
      <ImageViewport v-else-if="file.image" :src="file.image" :alt="file.path" />
      <ArchiveViewer v-else-if="file.archive" :archive="file.archive" />
      <SvgViewer
        v-else-if="
          /\.svg$/i.test(file.path) &&
          file.original === undefined &&
          (!file.scope || file.scope.kind !== 'compare')
        "
        :path="file.path"
        :project-id="isLiveFile(file) ? projectId : ''"
        :content="file.draft ?? file.content"
        :editable="isEditable(file)"
        :line="file.line"
        :end-line="file.endLine"
        :column="file.column"
        @change="emit('change', $event)"
        @save="emit('save')"
      />
      <HtmlViewer
        v-else-if="isHtml(file) && siteUrl"
        :path="file.path"
        :project-id="isLiveFile(file) ? projectId : ''"
        :content="file.draft ?? file.content"
        :saved="file.content"
        :site-url="siteUrl"
        :reload="file.htmlReload"
        :editable="isEditable(file)"
        :line="file.line"
        :end-line="file.endLine"
        :column="file.column"
        @change="emit('change', $event)"
        @save="emit('save')"
        @command="(id, args) => host.run(id, args)"
      />
      <TrajectoryDocumentView
        v-else-if="trajectoryFile"
        :content="file.draft ?? file.content"
        :path="file.path"
        :on-open-file="(path) => emit('open', path)"
      />
      <CsvViewer
        v-else-if="isCsv(file)"
        :project-id="projectId"
        :editable="isEditable(file)"
        :path="file.path"
        :content="file.draft ?? file.content"
        :mode="file.csvMode ?? 'table'"
        :error="file.saveError"
        :line="file.line"
        :end-line="file.endLine"
        :column="file.column"
        @change="emit('change', $event)"
        @command="(id, args) => host.run(id, args ?? { id: file.key })"
        @save="emit('save')"
        @ready="restoreScroll"
      />
      <MarkdownViewer
        :key="file.readonly ? revision : undefined"
        v-else-if="isMarkdown(file)"
        :project-id="projectId"
        :scope="file.scope"
        :editable="isEditable(file)"
        :path="file.path"
        :content="file.draft ?? file.content"
        :mode="file.markdownMode ?? 'document'"
        :error="file.saveError"
        :line="file.line"
        :end-line="file.endLine"
        :column="file.column"
        @change="emit('change', $event)"
        @mode="emit('mode', $event)"
        @command="(id, args) => host.run(id, args)"
        @save="emit('save')"
        @open="emit('open', $event)"
        @ready="restoreScroll"
      />
      <CodeViewer
        v-else-if="!file.virtual"
        :path="file.path"
        :project-id="isLiveFile(file) ? projectId : ''"
        :revision="revision"
        :content="file.draft ?? file.content"
        :editable="isEditable(file)"
        :original="file.original"
        :original-label="
          file.commit
            ? file.parent || '∅'
            : file.scope?.kind === 'compare'
              ? shortRevision(file.scope.from)
              : file.staged
                ? 'HEAD'
                : 'Индекс'
        "
        :modified-label="
          file.commit
            ? file.commit.slice(0, 7)
            : file.scope?.kind === 'compare'
              ? shortRevision(file.scope.to)
              : file.staged
                ? 'Индекс'
                : 'Рабочий файл'
        "
        :line="file.line"
        :end-line="file.endLine"
        :column="file.column"
        :staged="file.staged"
        @change="emit('change', $event)"
        @save="emit('save')"
        @ready="restoreScroll"
      />
    </div>
    <EditorStatusLine
      v-if="hasStatusLine"
      :path="file.path"
      :content="file.draft ?? file.content"
    />
  </UiPanel>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: calc(var(--control-h) - 4px);
  padding: 0 var(--sp-3);
  font: var(--fs-2xs) var(--mono);
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}
.topbar-path {
  display: block;
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  justify-content: flex-start;
  cursor: pointer;
}
.topbar-path:hover {
  color: var(--text);
}
.topbar-path:focus-visible {
  outline-offset: 2px;
}
.topbar-note {
  flex-shrink: 0;
  color: var(--faint);
}
.topbar-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--sp-1);
}
.file-error {
  margin: 0;
  padding: var(--sp-3);
  color: var(--err);
  font-size: var(--fs-xs);
  border-bottom: 1px solid var(--line);
}
.file-note {
  margin: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--muted);
  font-size: var(--fs-xs);
  border-bottom: 1px solid var(--line);
}

.file-conflict span {
  flex: 1;
  min-width: 200px;
}
.file-conflict button {
  padding: 2px var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.file-conflict button:hover {
  background: var(--active);
}
.panel-body {
  flex: 1;
  min-height: 0;
  position: relative;
}
@media (max-width: 600px) {
  .topbar-note {
    display: none;
  }
}
</style>
