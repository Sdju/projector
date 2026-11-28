<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, watch } from "vue";
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiPanel from "../../../../../common/ui/UiPanel.vue";
import UiVirtualList from "../../../../../common/ui/UiVirtualList.vue";
import { useCommandScope } from "../../../../../common/utilities/commands.ts";
import { parseCsv, serializeCsv } from "../lib/csv.ts";
import EditorTopbarActions from "./EditorTopbarActions.vue";

const CodeViewer = defineAsyncComponent(() => import("./CodeViewer.vue"));
const props = withDefaults(
  defineProps<{
    projectId: string;
    path: string;
    content: string;
    mode: "table" | "source";
    error?: string;
    editable?: boolean;
    line?: number;
    endLine?: number;
    column?: number;
  }>(),
  { editable: true },
);
const emit = defineEmits<{
  change: [content: string];
  save: [];
  command: [id: string, args?: unknown];
  ready: [];
}>();
const rows = ref<string[][]>([]);
const parseError = ref("");
const columnCount = computed(() => rows.value.reduce((max, row) => Math.max(max, row.length), 0));
const tableRows = computed(() => rows.value.map((cells, index) => ({ cells, index })));
const scrollElement = ref<HTMLElement | null>(null);
let lastEmitted: string | undefined;
watch(
  () => props.content,
  (content) => {
    if (content === lastEmitted) return;
    lastEmitted = undefined;
    try {
      rows.value = parseCsv(content);
      parseError.value = "";
    } catch (error) {
      rows.value = [];
      parseError.value = error instanceof Error ? error.message : "Не удалось разобрать CSV";
    }
  },
  { immediate: true },
);
watch(
  () => props.mode === "table" && !parseError.value,
  (showingTable) => {
    if (showingTable) void nextTick(() => emit("ready"));
  },
  { immediate: true },
);
function publish() {
  const next = serializeCsv(rows.value, props.content);
  lastEmitted = next;
  emit("change", next);
}
function updateCell(rowIndex: number, columnIndex: number, event: Event) {
  const row = rows.value[rowIndex]!;
  while (row.length <= columnIndex) row.push("");
  row[columnIndex] = (event.target as HTMLTextAreaElement).value;
  publish();
}
function addRow() {
  rows.value.push(Array.from({ length: columnCount.value || 1 }, () => ""));
  publish();
  emit("save");
}
function addColumn() {
  if (!rows.value.length) {
    rows.value.push([""]);
  } else {
    const nextWidth = columnCount.value + 1;
    for (const row of rows.value) {
      while (row.length < nextWidth) row.push("");
    }
  }
  publish();
  emit("save");
}
const canEditTable = () => props.editable && props.mode === "table" && !parseError.value;
const commands = useCommandScope(`csv-viewer:${props.path}`, () => ({
  surface: "csv-viewer",
  path: props.path,
}));
commands.scope.registerCommand({
  id: "ide.editor.csv.addRow",
  title: "Добавить строку в CSV",
  description: "Добавляет пустую строку в конец открытой CSV-таблицы и сохраняет файл.",
  enabled: canEditTable,
  run: addRow,
});
commands.scope.registerCommand({
  id: "ide.editor.csv.addColumn",
  title: "Добавить столбец в CSV",
  description:
    "Добавляет пустой столбец справа ко всем строкам открытой CSV-таблицы и сохраняет файл.",
  enabled: canEditTable,
  run: addColumn,
});
function focusOut(event: FocusEvent) {
  if (props.mode !== "table") return;
  const editor = event.currentTarget as HTMLElement;
  const target = event.relatedTarget;
  if (target instanceof Node && editor.contains(target)) return;
  emit("save");
}
</script>

<template>
  <UiPanel class="csv-viewer" aria-label="Таблица CSV" @focusout="focusOut">
    <p v-if="error" class="csv-error" role="alert">{{ error }}</p>
    <p v-if="parseError && mode === 'table'" class="csv-error" role="alert">
      {{ parseError }}
      <button type="button" @click="emit('command', 'ide.editor.csv.toggleSource')">
        Открыть исходник
      </button>
    </p>
    <EditorTopbarActions>
      <template v-if="editable && mode === 'table' && !parseError">
        <UiButton size="sm" appearance="quiet" @click="commands.run('ide.editor.csv.addRow')">
          <ProjectorIcon name="plus" aria-hidden="true" /> Строка
        </UiButton>
        <UiButton size="sm" appearance="quiet" @click="commands.run('ide.editor.csv.addColumn')">
          <ProjectorIcon name="plus" aria-hidden="true" /> Столбец
        </UiButton>
      </template>
      <UiButton
        shape="icon"
        size="sm"
        :aria-label="mode === 'source' ? 'Показать как таблицу' : 'Показать исходник'"
        :title="mode === 'source' ? 'Режим таблицы (CSV)' : 'Режим исходника (CSV)'"
        @click="emit('command', 'ide.editor.csv.toggleSource')"
      >
        <ProjectorIcon name="table-2" v-if="mode === 'source'" aria-hidden="true" />
        <ProjectorIcon name="code-xml" v-else aria-hidden="true" />
      </UiButton>
    </EditorTopbarActions>
    <div v-if="mode === 'table' && !parseError" ref="scrollElement" class="csv-table-scroll">
      <table v-if="rows.length" class="csv-table">
        <UiVirtualList
          :items="tableRows"
          :item-key="(row) => row.index"
          :scroll-element="scrollElement"
          :estimate-size="33"
          :overscan="8"
        >
          <template #default="{ rows: visibleRows, paddingAfter, measureElement }">
            <tbody>
              <template v-for="virtualRow in visibleRows" :key="virtualRow.key">
                <tr v-if="virtualRow.gapBefore" class="csv-virtual-gap" aria-hidden="true">
                  <td :colspan="columnCount + 1" :style="{ height: `${virtualRow.gapBefore}px` }" />
                </tr>
                <tr
                  :ref="measureElement"
                  :data-index="virtualRow.index"
                  :data-virtual-index="virtualRow.index"
                >
                  <th class="csv-row-number" scope="row">{{ virtualRow.index + 1 }}</th>
                  <td v-for="columnIndex in columnCount" :key="columnIndex">
                    <textarea
                      :value="virtualRow.item.cells[columnIndex - 1] ?? ''"
                      :readonly="!editable"
                      :aria-label="`Строка ${virtualRow.index + 1}, столбец ${columnIndex}`"
                      rows="1"
                      @input="updateCell(virtualRow.index, columnIndex - 1, $event)"
                    />
                  </td>
                </tr>
              </template>
              <tr v-if="paddingAfter" class="csv-virtual-gap" aria-hidden="true">
                <td :colspan="columnCount + 1" :style="{ height: `${paddingAfter}px` }" />
              </tr>
            </tbody>
          </template>
        </UiVirtualList>
      </table>
      <p v-else class="csv-empty">Пустой CSV-файл</p>
    </div>
    <CodeViewer
      v-else-if="mode === 'source'"
      :path="path"
      :project-id="projectId"
      :content="content"
      :line="line"
      :end-line="endLine"
      :column="column"
      :editable="editable"
      @change="emit('change', $event)"
      @save="emit('save')"
      @ready="emit('ready')"
    />
  </UiPanel>
</template>

<style scoped>
.csv-error {
  margin: 0;
  padding: 10px var(--sp-4);
  border-bottom: 1px solid var(--line);
  color: var(--err);
  font-size: var(--fs-xs);
}
.csv-error button {
  text-decoration: underline;
}
.csv-table-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.csv-table {
  border-collapse: separate;
  border-spacing: 0;
  min-width: 100%;
  table-layout: fixed;
}
.csv-table th,
.csv-table td {
  min-width: 160px;
  padding: 0;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}
.csv-table .csv-virtual-gap td {
  height: 0;
  padding: 0;
  border: 0;
}
.csv-table .csv-row-number {
  position: sticky;
  left: 0;
  z-index: 1;
  width: 42px;
  min-width: 42px;
  padding: 7px 8px;
  background: var(--bg-2);
  color: var(--muted);
  font: var(--fs-xs) var(--mono);
  text-align: right;
  user-select: none;
}
.csv-table textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  resize: vertical;
  border: 0;
  border-radius: 0;
  outline: 0;
  background: transparent;
  color: var(--text);
  font: var(--fs-sm) var(--sans);
  line-height: 20px;
}
.csv-table textarea:hover {
  background: var(--bg-2);
}
.csv-table textarea:focus {
  background: var(--bg-2);
  box-shadow: inset 0 0 0 1px var(--focus);
}
.csv-table textarea[readonly] {
  color: var(--muted);
}
.csv-empty {
  padding: var(--sp-4);
  color: var(--muted);
  font-size: var(--fs-sm);
}
</style>
