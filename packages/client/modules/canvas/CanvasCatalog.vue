<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { CanvasDocument, CanvasSummary } from "@ai-projector/core/modules/canvas/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { useTabReadout } from "../ui/runtime/index.ts";
import { changes, subscribeCanvas, type canvasHistory } from "./api.ts";

const props = defineProps<{
  projectId: string;
  execute: (id: string, args?: unknown) => Promise<unknown>;
}>();
const records = ref<CanvasSummary[]>([]);
const title = ref("");
const history = ref<{
  id: string;
  baseRevision: number;
  items: Awaited<ReturnType<typeof canvasHistory>>;
}>();
const drafts = ref<Record<string, string>>({});
const busy = ref(false);
const loading = ref(true);
const error = ref("");
const loadError = ref("");
const groups = computed(() => [
  { name: "Документы", items: records.value.filter((d) => !d.archived) },
  { name: "Архив", items: records.value.filter((d) => d.archived) },
]);
useTabReadout(() => ({ text: JSON.stringify(records.value) }));
let generation = 0;
let request = 0;
async function refresh() {
  const current = ++request;
  try {
    const list = (await props.execute("ide.canvas.list")) as CanvasSummary[];
    if (current === request) {
      records.value = list;
      loadError.value = "";
    }
  } catch (e) {
    if (current === request) loadError.value = String(e);
  } finally {
    if (current === request) loading.value = false;
  }
}
watch(
  () => props.projectId,
  (project, _, cleanup) => {
    generation++;
    history.value = undefined;
    records.value = [];
    drafts.value = {};
    title.value = "";
    error.value = "";
    busy.value = false;
    loading.value = true;
    const stale = ({ id, revision }: Pick<CanvasSummary, "id" | "revision">) =>
      !records.value.some((d) => d.id === id && d.revision >= revision);
    function changed(event: Event) {
      const { id, revision } = (event as CustomEvent<CanvasDocument>).detail;
      if (stale({ id, revision })) void refresh();
    }
    changes.addEventListener(project, changed);
    const stop = subscribeCanvas(project, stale, refresh);
    void refresh();
    cleanup(() => {
      generation++;
      request++;
      changes.removeEventListener(project, changed);
      stop();
    });
  },
  { immediate: true },
);

async function run(command: string, args: unknown) {
  if (busy.value) return;
  const current = generation;
  busy.value = true;
  error.value = "";
  try {
    const result = await props.execute(command, args);
    if (current !== generation) return;
    if (command === "ide.canvas.history") {
      const { canvasId, baseRevision } = args as { canvasId: string; baseRevision: number };
      history.value =
        history.value?.id === canvasId
          ? undefined
          : {
              id: canvasId,
              baseRevision,
              items: result as Awaited<ReturnType<typeof canvasHistory>>,
            };
    }
    if (command === "ide.canvas.rollback") history.value = undefined;
    if (command === "ide.canvas.create") title.value = "";
    if (command === "ide.canvas.rename")
      delete drafts.value[(args as { canvasId: string }).canvasId];
  } catch (e) {
    if (current === generation) {
      error.value = e instanceof Error ? e.message : String(e);
      await refresh();
    }
  } finally {
    if (current === generation) busy.value = false;
  }
}
</script>
<template>
  <article class="canvas-catalog">
    <h1>Canvas</h1>
    <form @submit.prevent="run('ide.canvas.create', { title: title.trim(), blocks: [] })">
      <input
        v-model="title"
        maxlength="200"
        required
        aria-label="Название нового документа"
        placeholder="Название нового документа"
        :disabled="busy"
      />
      <UiButton
        type="submit"
        appearance="solid"
        data-command="ide.canvas.create"
        :disabled="busy || !title.trim()"
        >Создать</UiButton
      >
    </form>
    <p v-if="error || loadError" role="alert">{{ error || loadError }}</p>
    <p v-if="loading">Загрузка…</p>
    <p v-else-if="!records.length">
      Создайте первый документ или попросите агента собрать его из блоков.
    </p>
    <template v-for="group in groups" :key="group.name">
      <section v-if="group.items.length">
        <h2>{{ group.name }} · {{ group.items.length }}</h2>
        <div v-for="doc in group.items" :key="doc.id" class="record">
          <UiButton
            appearance="quiet"
            class="open"
            data-command="ide.canvas.open"
            :disabled="busy"
            @click="run('ide.canvas.open', { canvasId: doc.id })"
            >{{ doc.title }}</UiButton
          >
          <UiButton
            size="sm"
            appearance="quiet"
            data-command="ide.canvas.history"
            :disabled="busy"
            @click="run('ide.canvas.history', { canvasId: doc.id, baseRevision: doc.revision })"
            >История · Версия {{ doc.revision }}</UiButton
          >
          <form
            v-if="!doc.archived"
            @submit.prevent="
              run('ide.canvas.rename', {
                canvasId: doc.id,
                baseRevision: doc.revision,
                title: drafts[doc.id]?.trim(),
              })
            "
          >
            <input
              v-model="drafts[doc.id]"
              :disabled="busy"
              maxlength="200"
              :aria-label="'Новое название для ' + doc.title"
              placeholder="Новое название"
            />
            <UiButton
              type="submit"
              size="sm"
              data-command="ide.canvas.rename"
              :disabled="busy || !drafts[doc.id]?.trim() || drafts[doc.id]?.trim() === doc.title"
              >Переименовать</UiButton
            >
          </form>
          <UiButton
            size="sm"
            :disabled="busy"
            :data-command="doc.archived ? 'ide.canvas.restore' : 'ide.canvas.archive'"
            @click="
              run(doc.archived ? 'ide.canvas.restore' : 'ide.canvas.archive', {
                canvasId: doc.id,
                baseRevision: doc.revision,
              })
            "
            >{{ doc.archived ? "Восстановить" : "В архив" }}</UiButton
          >
          <section v-if="history?.id === doc.id" class="versions">
            <p v-if="!history.items.length">Предыдущих версий нет</p>
            <div v-for="item in history.items" :key="item.revision">
              <small>{{ item.revision }} · {{ item.title }}</small>
              <UiButton
                v-for="id in Object.values(item.runs)"
                :key="id"
                size="sm"
                appearance="quiet"
                data-command="ide.workflow.run.open"
                @click="run('ide.workflow.run.open', { runId: id })"
                >Запуск {{ id.slice(0, 8) }}</UiButton
              >
              <UiButton
                v-if="!doc.archived"
                size="sm"
                :disabled="busy || doc.revision !== history.baseRevision"
                data-command="ide.canvas.rollback"
                @click="
                  run('ide.canvas.rollback', {
                    canvasId: doc.id,
                    baseRevision: doc.revision,
                    revision: item.revision,
                  })
                "
                >Вернуть версию {{ item.revision }}</UiButton
              >
            </div>
            <p v-if="doc.revision !== history.baseRevision">
              Документ изменился. Откройте историю заново.
            </p>
          </section>
        </div>
      </section>
    </template>
  </article>
</template>
<style scoped>
.versions {
  flex-basis: 100%;
  max-height: 20rem;
  overflow: auto;
}
.versions div {
  display: flex;
  gap: var(--sp-2);
  align-items: center;
  flex-wrap: wrap;
  padding: var(--sp-1);
}
.versions small {
  flex: 1;
  overflow-wrap: anywhere;
}
.canvas-catalog {
  max-width: 900px;
  margin: auto;
  padding: clamp(12px, 4%, 36px);
  display: grid;
  gap: var(--sp-4);
  grid-template-columns: minmax(0, 1fr);
}
h1,
h2,
p {
  margin: 0;
}
h1 {
  font-size: 1.5em;
}
h2,
small,
p {
  color: var(--muted);
  font-size: var(--fs-xs);
}
h2 {
  margin-bottom: var(--sp-2);
}
.record,
form {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  min-width: 0;
}
.record {
  padding: var(--sp-3) 0;
  border-top: 1px solid var(--line);
}
.open {
  flex: 1 1 160px;
  white-space: normal;
  overflow-wrap: anywhere;
  justify-content: flex-start;
  text-align: left;
  height: auto;
  min-width: 0;
}
form {
  flex: 1 1 280px;
}
input {
  min-width: 80px;
  flex: 1;
  padding: var(--sp-2);
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--text);
  font: inherit;
}
[role="alert"] {
  color: var(--danger);
}
</style>
