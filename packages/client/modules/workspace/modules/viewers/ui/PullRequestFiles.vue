<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiHeading from "../../../../../common/ui/UiHeading.vue";
import UiHint from "../../../../../common/ui/UiHint.vue";
import { computed, ref, watch } from "vue";
import { countRu } from "../../../../../common/utilities/plural.ts";
import type {
  PullRequestComparison,
  PullRequestDiffRefs,
  PullRequestFile,
} from "@ai-projector/core/modules/workspace/index.ts";
import { useFileIconTheme } from "../../../../file-icons/index.ts";
import ChangedFileRow from "./ChangedFileRow.vue";
import { CHANGED_FILES_PREVIEW, type ChangedFileItem } from "../lib/changed-files.ts";

/** Изменённые файлы merge request: список, раскрываемый diff и вход в дерево панели. */
const props = defineProps<{
  files: PullRequestFile[];
  changedFiles: number;
  changedFilesCapped?: boolean;
  filesTruncated: boolean;
  diffRefs?: PullRequestDiffRefs;
  expanded: Set<string>;
  heights: Record<string, number>;
  diffs: Record<string, { loading: boolean; error: string; data?: PullRequestComparison }>;
  /** Host in the notes: GitLab or GitHub. */
  host?: string;
}>();
const emit = defineEmits<{
  toggle: [path: string, open?: boolean];
  toggleAll: [];
  open: [path: string, pinned?: boolean];
  openTree: [];
  resize: [path: string, height: number];
}>();
const { resolver } = useFileIconTheme();
const host = computed(() => props.host ?? "GitLab");
const MARK: Record<PullRequestFile["status"], string> = {
  added: "A",
  removed: "D",
  modified: "M",
  renamed: "R",
  copied: "C",
  changed: "M",
  unchanged: "·",
};
const files = computed<ChangedFileItem[]>(() =>
  props.files.map((file) => {
    const name = file.path.split("/").at(-1)!;
    return {
      path: file.path,
      name,
      directory: file.path.split("/").slice(0, -1).join("/"),
      icon: resolver.value.resolve({ name, path: file.path, directory: false }, false),
      previousPath: file.previousPath,
      mark: MARK[file.status],
      additions: file.additions,
      deletions: file.deletions,
      binary: !!file.binary,
      tooLarge: file.tooLarge,
      generated: file.generated,
      expandable: !!props.diffRefs && !file.binary && !file.tooLarge,
      openable: !!props.diffRefs && !file.binary && !file.tooLarge,
      disabledTitle: !props.diffRefs
        ? "Diff недоступен"
        : file.binary
          ? "Бинарный файл"
          : file.tooLarge
            ? "Файл слишком большой для diff"
            : "Показать изменения",
      share:
        file.additions + file.deletions ? file.additions / (file.additions + file.deletions) : 0,
    };
  }),
);
const textFiles = computed(() => files.value.filter((file) => file.expandable));
const additions = computed(() => props.files.reduce((sum, file) => sum + file.additions, 0));
const deletions = computed(() => props.files.reduce((sum, file) => sum + file.deletions, 0));
const showTrees = computed(() => !!props.diffRefs);
const totalFiles = computed(() =>
  props.changedFilesCapped ? `${props.changedFiles}+` : String(props.changedFiles),
);
const listOpen = ref(false);
const hiddenCount = computed(() => Math.max(0, files.value.length - CHANGED_FILES_PREVIEW));
const visibleFiles = computed(() =>
  listOpen.value || hiddenCount.value === 0
    ? files.value
    : files.value.slice(0, CHANGED_FILES_PREVIEW),
);
watch(
  () => props.files,
  () => {
    listOpen.value = false;
  },
);
</script>

<template>
  <section class="changes">
    <div class="head">
      <UiHeading as="h3" size="sm" tone="secondary" :space-after="0">
        Изменённые файлы <span class="count">{{ files.length }}</span>
      </UiHeading>
      <span class="totals">
        <b class="add">+{{ additions }}</b>
        <b class="del">−{{ deletions }}</b>
      </span>
      <UiButton
        v-if="showTrees"
        size="sm"
        data-command="ide.mergeRequest.files.open"
        title="Открыть дерево изменений в боковой панели"
        @click="emit('openTree')"
      >
        <ProjectorIcon name="list-tree" aria-hidden="true" />
        Дерево
      </UiButton>
      <UiButton
        v-if="textFiles.length && diffRefs"
        size="sm"
        data-command="ide.mergeRequest.files.toggleAll"
        @click="emit('toggleAll')"
      >
        {{ expanded.size ? "Свернуть всё" : "Развернуть всё" }}
      </UiButton>
    </div>
    <UiHint v-if="!files.length" size="xs" leading="inherit" :space-before="2" class="note"
      >Файлов нет</UiHint
    >
    <ul v-else class="file-list">
      <ChangedFileRow
        v-for="file in visibleFiles"
        :key="file.path"
        :file="file"
        :expanded="expanded.has(file.path)"
        :diff="diffs[file.path]"
        :height="heights[file.path]"
        open-command="ide.mergeRequest.file.open"
        :host="host"
        @toggle="(open) => emit('toggle', file.path, open)"
        @open="emit('open', file.path)"
        @resize="emit('resize', file.path, $event)"
      />
      <li v-if="hiddenCount" class="more">
        <UiButton
          size="sm"
          appearance="quiet"
          :title="listOpen ? 'Свернуть список' : 'Показать все файлы'"
          @click="listOpen = !listOpen"
        >
          {{ listOpen ? "Свернуть" : `Ещё ${countRu(hiddenCount, "файл", "файла", "файлов")}` }}
        </UiButton>
      </li>
    </ul>
    <UiHint
      v-if="filesTruncated || changedFilesCapped"
      size="xs"
      leading="inherit"
      :space-before="2"
      class="note"
    >
      Показано {{ files.length }} из {{ totalFiles }} файлов. Остальные — на {{ host }}.
    </UiHint>
    <UiHint
      v-if="filesTruncated && files.length"
      size="xs"
      leading="inherit"
      :space-before="2"
      class="note"
    >
      Суммы +/− посчитаны по показанным файлам.
    </UiHint>
    <UiHint v-if="!diffRefs" size="xs" leading="inherit" :space-before="2" class="note">
      Diff файлов этого источника пока недоступен. Изменённые файлы можно посмотреть на {{ host }}.
    </UiHint>
  </section>
</template>

<style scoped>
.changes {
  margin-top: var(--sp-4);
}
.head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-bottom: var(--sp-2);
}
.count {
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.totals {
  margin-left: auto;
  font: var(--fs-2xs) var(--mono);
}
.head :deep(.btn svg) {
  width: 13px;
  height: 13px;
}
.file-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  overflow: hidden;
}
.file-list li + li {
  border-top: 1px solid var(--line);
}
.more {
  display: flex;
  justify-content: center;
  padding: 2px;
}
.more :deep(.btn) {
  width: 100%;
  min-height: var(--control-h-sm);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.add,
.del {
  flex-shrink: 0;
  font: var(--fs-2xs) var(--mono);
}
.add {
  color: var(--run);
}
.del {
  color: var(--err);
}
</style>
