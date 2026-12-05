<script setup lang="ts">
import { computed, ref } from "vue";
import type {
  WorkflowDescriptor,
  WorkflowSource,
} from "@ai-projector/core/modules/workflows/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import {
  forkWorkflowScript,
  setProjectWorkflowsTrust,
  startWorkflowRun,
  stopWorkflowRun,
} from "../api/client.ts";
import { registerWorkflowCommands } from "../model/commands.ts";
import {
  relativeProjectPath,
  statusDotTone,
  statusLabel,
  useWorkflowsStore,
} from "../model/store.ts";

const props = defineProps<{
  projectId?: string;
}>();

const emit = defineEmits<{
  openWorkflow: [workflowId: string, title?: string];
  openRun: [runId: string, title?: string];
  openSlots: [];
  openFile: [path: string];
}>();

const query = ref("");
const busyId = ref<string | null>(null);
const localError = ref("");

const { catalog, runs, loading, error, refresh } = useWorkflowsStore(() => props.projectId);

const activeRuns = computed(() =>
  runs.value.filter(
    (run) => run.status === "running" || run.status === "needs-user" || run.status === "queued",
  ),
);

const recentRuns = computed(() =>
  runs.value
    .filter(
      (run) => run.status !== "running" && run.status !== "needs-user" && run.status !== "queued",
    )
    .slice(0, 8),
);

const filteredWorkflows = computed(() => {
  const list = catalog.value?.workflows ?? [];
  const q = query.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (item) =>
      item.title.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q) ||
      (item.description ?? "").toLowerCase().includes(q) ||
      (item.slot ?? "").toLowerCase().includes(q),
  );
});

const SOURCE_ORDER: { key: WorkflowSource; label: string }[] = [
  { key: "project", label: "Проект (.projector/workflows)" },
  { key: "user", label: "Пользователь" },
  { key: "builtin", label: "Встроенные" },
];

const groupedWorkflows = computed(() =>
  SOURCE_ORDER.map((group) => ({
    ...group,
    items: filteredWorkflows.value.filter((item) => item.source === group.key),
  })).filter((group) => group.items.length > 0),
);

function boundSlotFor(workflowId: string): string | undefined {
  return catalog.value?.bindings.find((binding) => binding.workflowId === workflowId)?.slot;
}

async function quickRun(wf: WorkflowDescriptor): Promise<void> {
  localError.value = "";
  busyId.value = wf.id;
  try {
    const run = await startWorkflowRun({
      workflowId: wf.id,
      projectId: props.projectId,
    });
    await refresh();
    emit("openRun", run.id, run.workflowTitle);
  } catch (cause) {
    localError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = null;
  }
}

async function openOrForkCode(wf: WorkflowDescriptor): Promise<void> {
  localError.value = "";
  const rel = relativeProjectPath(wf.filePath);
  if (rel) {
    emit("openFile", rel);
    return;
  }
  if (!wf.forkable || !props.projectId) return;
  busyId.value = wf.id;
  try {
    const created = await forkWorkflowScript({
      sourceId: wf.id,
      target: "project",
      projectId: props.projectId,
    });
    await refresh();
    const createdRel = relativeProjectPath(created.filePath);
    if (createdRel) emit("openFile", createdRel);
  } catch (cause) {
    localError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = null;
  }
}

async function handleTrust(): Promise<void> {
  if (!props.projectId) return;
  localError.value = "";
  try {
    await setProjectWorkflowsTrust(props.projectId, true);
    await refresh();
  } catch (cause) {
    localError.value = cause instanceof Error ? cause.message : String(cause);
  }
}

async function handleStop(runId: string): Promise<void> {
  localError.value = "";
  try {
    await stopWorkflowRun(runId);
    await refresh();
  } catch (cause) {
    localError.value = cause instanceof Error ? cause.message : String(cause);
  }
}

registerWorkflowCommands({
  scopeId: "workflows:aside",
  projectId: () => props.projectId,
  refresh,
  selectRun: async (runId) => {
    emit("openRun", runId);
  },
});

defineExpose({ refresh });
</script>

<template>
  <div class="wf-aside">
    <div class="wf-aside-toolbar">
      <UiControl
        v-model="query"
        appearance="inset"
        grow
        placeholder="Поиск workflows…"
        aria-label="Поиск workflows"
      />
      <UiButton
        shape="icon"
        size="sm"
        title="Слоты IDE"
        aria-label="Открыть слоты Workflows"
        @click="emit('openSlots')"
      >
        <ProjectorIcon name="zap" :size="14" />
      </UiButton>
      <UiButton
        shape="icon"
        size="sm"
        :busy="loading"
        title="Обновить"
        aria-label="Обновить список Workflows"
        @click="refresh"
      >
        <ProjectorIcon name="refresh" :size="14" />
      </UiButton>
    </div>

    <div v-if="localError || error" class="wf-aside-error">{{ localError || error }}</div>

    <div
      v-if="catalog?.projectTrust?.present && !catalog.projectTrust.trusted"
      class="wf-aside-trust"
    >
      <div class="wf-aside-trust-text">
        {{
          catalog.projectTrust.revoked
            ? "Скрипты .projector/workflows изменились — требуется повторное доверие."
            : "В проекте найдены .projector/workflows. Подтвердите доверие для запуска."
        }}
      </div>
      <UiButton appearance="solid" size="sm" @click="handleTrust">Доверять</UiButton>
    </div>

    <div class="wf-aside-scroll">
      <section v-if="activeRuns.length" class="wf-aside-section">
        <div class="wf-aside-heading">
          <span>Активные запуски</span>
          <UiBadge tone="info" mono>{{ activeRuns.length }}</UiBadge>
        </div>
        <div
          v-for="run in activeRuns"
          :key="run.id"
          class="wf-aside-row is-clickable"
          @click="emit('openRun', run.id, run.workflowTitle)"
        >
          <UiStatusDot :tone="statusDotTone(run.status)" />
          <div class="wf-aside-row-main">
            <div class="wf-aside-row-title">{{ run.workflowTitle }}</div>
            <div class="wf-aside-row-sub">
              #{{ run.id.slice(0, 6) }}
              <template v-if="run.parentRunId"> · ↳ #{{ run.parentRunId.slice(0, 6) }}</template>
              · {{ statusLabel(run.status) }}
            </div>
          </div>
          <UiButton shape="icon" size="sm" title="Остановить" @click.stop="handleStop(run.id)">
            <ProjectorIcon name="square" :size="12" />
          </UiButton>
        </div>
      </section>

      <section v-for="group in groupedWorkflows" :key="group.key" class="wf-aside-section">
        <div class="wf-aside-heading">
          <span>{{ group.label }}</span>
          <UiBadge mono>{{ group.items.length }}</UiBadge>
        </div>
        <div
          v-for="wf in group.items"
          :key="wf.id"
          class="wf-aside-row is-clickable"
          @click="emit('openWorkflow', wf.id, wf.title)"
        >
          <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
          <div class="wf-aside-row-main">
            <div class="wf-aside-row-title">
              <span>{{ wf.title }}</span>
              <UiBadge v-if="boundSlotFor(wf.id)" tone="info" mono>
                {{ boundSlotFor(wf.id) }}
              </UiBadge>
            </div>
            <div class="wf-aside-row-sub">
              {{ wf.error ? wf.error : wf.id }}
            </div>
          </div>
          <div class="wf-aside-row-actions" @click.stop>
            <UiButton
              v-if="relativeProjectPath(wf.filePath) || (wf.forkable && projectId)"
              shape="icon"
              size="sm"
              :title="relativeProjectPath(wf.filePath) ? 'Открыть код' : 'Форкнуть в проект'"
              @click="openOrForkCode(wf)"
            >
              <ProjectorIcon name="code" :size="13" />
            </UiButton>
            <UiButton
              shape="icon"
              size="sm"
              :disabled="!wf.trusted || Boolean(wf.error) || busyId === wf.id"
              :busy="busyId === wf.id"
              title="Запустить"
              @click="quickRun(wf)"
            >
              <ProjectorIcon name="play" :size="13" />
            </UiButton>
          </div>
        </div>
      </section>

      <section v-if="recentRuns.length" class="wf-aside-section">
        <div class="wf-aside-heading">
          <span>Недавние запуски</span>
          <UiBadge mono>{{ recentRuns.length }}</UiBadge>
        </div>
        <div
          v-for="run in recentRuns"
          :key="run.id"
          class="wf-aside-row is-clickable"
          @click="emit('openRun', run.id, run.workflowTitle)"
        >
          <UiStatusDot :tone="statusDotTone(run.status)" />
          <div class="wf-aside-row-main">
            <div class="wf-aside-row-title">{{ run.workflowTitle }}</div>
            <div class="wf-aside-row-sub">
              #{{ run.id.slice(0, 6) }}
              <template v-if="run.parentRunId"> · ↳ #{{ run.parentRunId.slice(0, 6) }}</template>
              · {{ run.stepCount }} ш. · {{ statusLabel(run.status) }}
            </div>
          </div>
        </div>
      </section>

      <section v-if="catalog?.slots.length" class="wf-aside-section">
        <div class="wf-aside-heading">
          <span>Слоты IDE</span>
          <UiButton appearance="quiet" size="sm" @click="emit('openSlots')">Настроить</UiButton>
        </div>
        <div
          v-for="slot in catalog.slots"
          :key="slot.id"
          class="wf-aside-row is-clickable"
          @click="emit('openSlots')"
        >
          <ProjectorIcon name="zap" :size="13" class="wf-aside-icon" />
          <div class="wf-aside-row-main">
            <div class="wf-aside-row-title">{{ slot.title }}</div>
            <div class="wf-aside-row-sub">
              {{ catalog.bindings.find((b) => b.slot === slot.id)?.workflowId ?? "не назначен" }}
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.wf-aside {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 8px;
  padding: 8px;
}

.wf-aside-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
}

.wf-aside-scroll {
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
  min-height: 0;
  flex: 1;
}

.wf-aside-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wf-aside-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 4px;
  font-size: var(--fs-2xs);
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.wf-aside-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--r-sm);
  border: 1px solid transparent;
  transition:
    background 120ms ease,
    border-color 120ms ease;
}

.wf-aside-row.is-clickable {
  cursor: pointer;
}

.wf-aside-row.is-clickable:hover {
  background: var(--bg-2, rgba(128, 128, 128, 0.1));
  border-color: var(--line);
}

.wf-aside-icon {
  color: var(--muted);
  flex-shrink: 0;
}

.wf-aside-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wf-aside-row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wf-aside-row-sub {
  font-size: var(--fs-2xs);
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wf-aside-row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.wf-aside-trust {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--r-sm);
  border: 1px solid var(--warn, #d97706);
  background: rgba(245, 158, 11, 0.08);
  font-size: var(--fs-xs);
}

.wf-aside-error {
  color: var(--danger, #f87171);
  font-size: var(--fs-xs);
  padding: 0 4px;
}
</style>
