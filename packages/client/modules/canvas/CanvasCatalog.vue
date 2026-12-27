<script setup lang="ts">
import { UiEmpty } from "../ui/UiEmpty/index.ts";
import { UiMessage } from "../ui/UiMessage/index.ts";
import { computed, ref, watch } from "vue";
import type { CanvasDocument, CanvasSummary } from "@ai-projector/core/modules/canvas/index.ts";
import { ProjectorIcon } from "../ui/icons/index.ts";
import { UiBadge } from "../ui/UiBadge/index.ts";
import { UiButton } from "../ui/UiButton/index.ts";
import { UiControl } from "../ui/UiControl/index.ts";
import { UiLoader } from "../ui/UiLoader/index.ts";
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
    <header class="catalog-head">
      <div>
        <h1>Canvas</h1>
        <p class="catalog-subtitle">Документы и интерактивные рабочие вкладки проекта</p>
      </div>
    </header>

    <form
      class="create-form"
      @submit.prevent="run('ide.canvas.create', { title: title.trim(), blocks: [] })"
    >
      <UiControl
        v-model="title"
        appearance="inset"
        grow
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
      >
        <ProjectorIcon name="plus" aria-hidden="true" />
        Создать
      </UiButton>
    </form>

    <UiMessage v-if="error || loadError" role="alert" tone="danger" size="xs" flush wrap>{{
      error || loadError
    }}</UiMessage>
    <UiLoader v-if="loading" :padding="4" />
    <UiEmpty v-else-if="!records.length"
      >Создайте первый документ или попросите агента собрать его из блоков.</UiEmpty
    >
    <template v-for="group in groups" :key="group.name">
      <section v-if="group.items.length" class="catalog-group">
        <div class="group-head">
          <h2>{{ group.name }}</h2>
          <UiBadge mono>{{ group.items.length }}</UiBadge>
        </div>
        <div class="records-list">
          <div v-for="doc in group.items" :key="doc.id" class="record">
            <div class="record-main">
              <UiButton
                appearance="quiet"
                class="open"
                data-command="ide.canvas.open"
                :disabled="busy"
                @click="run('ide.canvas.open', { canvasId: doc.id })"
              >
                <ProjectorIcon name="layout-template" aria-hidden="true" />
                <span>{{ doc.title }}</span>
              </UiButton>
              <div class="record-actions">
                <UiButton
                  size="sm"
                  appearance="quiet"
                  :active="history?.id === doc.id"
                  data-command="ide.canvas.history"
                  :disabled="busy"
                  @click="
                    run('ide.canvas.history', { canvasId: doc.id, baseRevision: doc.revision })
                  "
                >
                  <ProjectorIcon name="history" aria-hidden="true" />
                  История · Версия {{ doc.revision }}
                </UiButton>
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
                >
                  <ProjectorIcon
                    :name="doc.archived ? 'archive-restore' : 'archive'"
                    aria-hidden="true"
                  />
                  {{ doc.archived ? "Восстановить" : "В архив" }}
                </UiButton>
              </div>
            </div>

            <form
              v-if="!doc.archived"
              class="rename-form"
              @submit.prevent="
                run('ide.canvas.rename', {
                  canvasId: doc.id,
                  baseRevision: doc.revision,
                  title: drafts[doc.id]?.trim(),
                })
              "
            >
              <UiControl
                v-model="drafts[doc.id]"
                appearance="inset"
                grow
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
              >
                <ProjectorIcon name="pencil" aria-hidden="true" />
                Переименовать
              </UiButton>
            </form>

            <section v-if="history?.id === doc.id" class="versions">
              <p v-if="!history.items.length" class="versions-empty">Предыдущих версий нет</p>
              <div v-for="item in history.items" :key="item.revision" class="version-row">
                <UiBadge mono>v{{ item.revision }}</UiBadge>
                <small>{{ item.revision }} · {{ item.title }}</small>
                <UiButton
                  v-for="id in Object.values(item.runs)"
                  :key="id"
                  size="sm"
                  appearance="quiet"
                  data-command="ide.workflow.run.open"
                  @click="run('ide.workflow.run.open', { runId: id })"
                >
                  <ProjectorIcon name="workflow" aria-hidden="true" />
                  Запуск {{ id.slice(0, 8) }}
                </UiButton>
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
                >
                  <ProjectorIcon name="rotate-ccw" aria-hidden="true" />
                  Вернуть версию {{ item.revision }}
                </UiButton>
              </div>
              <p v-if="doc.revision !== history.baseRevision" class="versions-stale">
                Документ изменился. Откройте историю заново.
              </p>
            </section>
          </div>
        </div>
      </section>
    </template>
  </article>
</template>
<style scoped>
.canvas-catalog {
  width: 100%;
  max-width: 960px;
  margin-inline: auto;
  padding: var(--sp-5) clamp(var(--sp-3), 3vw, var(--sp-6));
  display: grid;
  gap: var(--sp-4);
  grid-template-columns: minmax(0, 1fr);
}
.catalog-head h1 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-lg);
  font-weight: 600;
  letter-spacing: -0.02em;
}
.catalog-subtitle {
  margin: var(--sp-1) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.create-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
}
.create-form :deep(svg),
.record :deep(.btn svg) {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.catalog-group {
  display: grid;
  gap: var(--sp-2);
}
.group-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.group-head h2 {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: 600;
  letter-spacing: var(--track-label);
  text-transform: uppercase;
}
.records-list {
  display: grid;
  gap: var(--sp-2);
}
.record {
  display: grid;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--theme-inset-background, var(--bg-2));
  min-width: 0;
}
.record-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
  min-width: 0;
}
.record-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.open {
  flex: 1 1 200px;
  padding-inline: var(--sp-2);
  white-space: normal;
  overflow-wrap: anywhere;
  justify-content: flex-start;
  text-align: left;
  height: auto;
  min-width: 0;
  font-size: var(--fs-sm);
  font-weight: 500;
}
.rename-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
}
.versions {
  display: grid;
  gap: var(--sp-1);
  padding-top: var(--sp-2);
  border-top: 1px solid color-mix(in srgb, var(--line) 65%, transparent);
  max-height: 20rem;
  overflow: auto;
}
.version-row {
  display: flex;
  gap: var(--sp-2);
  align-items: center;
  flex-wrap: wrap;
  padding: var(--sp-1) var(--sp-2);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-3));
}
.version-row small {
  flex: 1;
  color: var(--text-2);
  font-size: var(--fs-xs);
  overflow-wrap: anywhere;
}
.versions-empty,
.versions-stale {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.versions-stale {
  color: var(--warn);
}
</style>
