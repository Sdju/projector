<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  WorkflowDescriptor,
  WorkflowSource,
} from "@ai-projector/core/modules/workflows/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiScrollArea from "../../../common/ui/UiScrollArea.vue";
import UiSidebarHeader from "../../../common/ui/UiSidebarHeader.vue";
import UiSidebarSearch from "../../../common/ui/UiSidebarSearch.vue";
import UiSidebarSection from "../../../common/ui/UiSidebarSection.vue";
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
import {
  loadStartPresets,
  preparePresetCanvas,
  presetBindsCanvas,
  startWorkflowPreset,
  workflowPresetsOf,
  WorkflowPresetFormDialog,
} from "../../agent-presets/index.ts";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";

const props = defineProps<{
  projectId?: string;
}>();

const emit = defineEmits<{
  openWorkflow: [workflowId: string, title?: string];
  openRun: [runId: string, title?: string];
  openCanvas: [canvasId: string, title?: string];
  openSlots: [];
  openFile: [path: string];
}>();

const query = ref("");
const busyId = ref<string | null>(null);
const localError = ref("");
const collapsed = ref<Record<string, boolean>>({});
const workflowPresets = ref<AgentPresetView[]>([]);
const formPreset = ref<AgentPresetView>();

function isSectionOpen(key: string): boolean {
  if (query.value.trim()) return true;
  return !collapsed.value[key];
}

function toggleSection(key: string): void {
  collapsed.value = { ...collapsed.value, [key]: !collapsed.value[key] };
}

const { catalog, runs, loading, error, refresh } = useWorkflowsStore(() => props.projectId);

let presetLoadGeneration = 0;
async function loadWorkflowPresets(): Promise<void> {
  const generation = ++presetLoadGeneration;
  try {
    const loaded = await loadStartPresets(props.projectId);
    if (generation === presetLoadGeneration) {
      workflowPresets.value = workflowPresetsOf(loaded.presets);
    }
  } catch {
    if (generation === presetLoadGeneration) workflowPresets.value = [];
  }
}

watch(
  () => props.projectId,
  () => {
    formPreset.value = undefined;
    void loadWorkflowPresets();
  },
  { immediate: true },
);

const visibleWorkflowPresets = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return workflowPresets.value;
  return workflowPresets.value.filter(
    (preset) =>
      preset.title.toLowerCase().includes(q) ||
      (preset.description ?? "").toLowerCase().includes(q) ||
      (preset.workflowId ?? "").toLowerCase().includes(q),
  );
});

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

async function launchPreset(preset: AgentPresetView, formData?: unknown): Promise<void> {
  if (busyId.value) return;
  localError.value = "";
  busyId.value = preset.id;
  try {
    const run = await startWorkflowPreset(preset, props.projectId, formData);
    formPreset.value = undefined;
    await refresh();
    if (run.canvas) emit("openCanvas", run.canvas.id, run.canvas.title);
    else emit("openRun", run.id, run.workflowTitle);
  } catch (cause) {
    localError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = null;
  }
}

async function openCanvasPreset(preset: AgentPresetView): Promise<void> {
  if (busyId.value) return;
  localError.value = "";
  busyId.value = preset.id;
  try {
    if (!props.projectId) throw new Error("Canvas для пресета доступен только в проекте");
    const canvas = await preparePresetCanvas(preset, props.projectId);
    emit("openCanvas", canvas.id, canvas.title);
  } catch (cause) {
    localError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = null;
  }
}

function pickPreset(preset: AgentPresetView): void {
  if (presetBindsCanvas(preset)) {
    void openCanvasPreset(preset);
    return;
  }
  if (preset.form) {
    formPreset.value = preset;
    return;
  }
  void launchPreset(preset);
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

defineExpose({
  refresh: async () => {
    await refresh();
    await loadWorkflowPresets();
  },
  refreshing: loading,
});
</script>

<template>
  <div class="wf-aside">
    <UiSidebarHeader title="Workflows" :count="catalog?.workflows.length || undefined">
      <template #actions>
        <UiButton
          shape="icon"
          size="sm"
          title="Слоты IDE"
          aria-label="Открыть слоты Workflows"
          @click="emit('openSlots')"
        >
          <ProjectorIcon name="zap" aria-hidden="true" />
        </UiButton>
      </template>
    </UiSidebarHeader>

    <UiSidebarSearch v-model="query" placeholder="Поиск workflows…" aria-label="Поиск workflows" />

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

    <UiScrollArea class="wf-aside-scroll">
      <UiSidebarSection
        v-if="visibleWorkflowPresets.length"
        title="Пресеты"
        :count="visibleWorkflowPresets.length"
        :open="isSectionOpen('presets')"
        @toggle="toggleSection('presets')"
      >
        <div
          v-for="preset in visibleWorkflowPresets"
          :key="`${preset.source}-${preset.id}`"
          class="wf-aside-row is-clickable"
          @click="pickPreset(preset)"
        >
          <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
          <div class="wf-aside-row-main">
            <div class="wf-aside-row-title">
              <span class="wf-aside-row-title-text">{{ preset.title }}</span>
              <UiBadge v-if="presetBindsCanvas(preset)" tone="info">Canvas</UiBadge>
              <UiBadge v-else-if="preset.form" tone="info">форма</UiBadge>
            </div>
            <div class="wf-aside-row-sub">
              {{ preset.description || preset.workflowId }}
            </div>
          </div>
          <div class="wf-aside-row-actions" @click.stop>
            <UiButton
              shape="icon"
              size="sm"
              :disabled="busyId === preset.id"
              :busy="busyId === preset.id"
              :title="
                presetBindsCanvas(preset)
                  ? 'Открыть форму на Canvas'
                  : preset.form
                    ? 'Заполнить форму и запустить'
                    : 'Запустить'
              "
              @click="pickPreset(preset)"
            >
              <ProjectorIcon
                :name="presetBindsCanvas(preset) || preset.form ? 'list-checks' : 'play'"
                :size="13"
              />
            </UiButton>
          </div>
        </div>
      </UiSidebarSection>

      <UiSidebarSection
        v-if="activeRuns.length"
        title="Активные запуски"
        :count="activeRuns.length"
        :open="isSectionOpen('active')"
        @toggle="toggleSection('active')"
      >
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
      </UiSidebarSection>

      <UiSidebarSection
        v-for="(group, index) in groupedWorkflows"
        :key="group.key"
        :title="group.label"
        :count="group.items.length"
        :bordered="index > 0 || activeRuns.length > 0 || visibleWorkflowPresets.length > 0"
        :open="isSectionOpen(`group:${group.key}`)"
        @toggle="toggleSection(`group:${group.key}`)"
      >
        <div
          v-for="wf in group.items"
          :key="wf.id"
          class="wf-aside-row is-clickable"
          @click="emit('openWorkflow', wf.id, wf.title)"
        >
          <ProjectorIcon name="waypoints" :size="14" class="wf-aside-icon" />
          <div class="wf-aside-row-main">
            <div class="wf-aside-row-title">
              <span class="wf-aside-row-title-text">{{ wf.title }}</span>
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
              v-if="wf.launchForm || wf.inputSchema !== undefined"
              shape="icon"
              size="sm"
              title="Параметры запуска"
              :aria-label="`Параметры запуска: ${wf.title}`"
              @click="emit('openWorkflow', wf.id, wf.title)"
            >
              <ProjectorIcon name="settings" :size="13" />
            </UiButton>
            <UiButton
              v-else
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
      </UiSidebarSection>

      <UiSidebarSection
        v-if="recentRuns.length"
        title="Недавние запуски"
        :count="recentRuns.length"
        :bordered="
          groupedWorkflows.length > 0 || activeRuns.length > 0 || visibleWorkflowPresets.length > 0
        "
        :open="isSectionOpen('recent')"
        @toggle="toggleSection('recent')"
      >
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
      </UiSidebarSection>

      <UiSidebarSection
        v-if="catalog?.slots.length"
        title="Слоты IDE"
        :count="catalog.slots.length"
        :bordered="
          groupedWorkflows.length > 0 ||
          activeRuns.length > 0 ||
          recentRuns.length > 0 ||
          visibleWorkflowPresets.length > 0
        "
        :open="isSectionOpen('slots')"
        @toggle="toggleSection('slots')"
      >
        <template #actions>
          <UiButton appearance="quiet" size="sm" @click="emit('openSlots')">Настроить</UiButton>
        </template>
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
      </UiSidebarSection>
    </UiScrollArea>
    <WorkflowPresetFormDialog
      v-if="formPreset"
      :preset="formPreset"
      :project-id="projectId"
      :busy="busyId === formPreset.id"
      :error="localError"
      @cancel="formPreset = undefined"
      @submit="(data) => void launchPreset(formPreset!, data)"
    />
  </div>
</template>

<style scoped>
.wf-aside {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.wf-aside-scroll {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}

.wf-aside-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 6px var(--sp-3);
  transition: background var(--t-fast);
}

.wf-aside-row.is-clickable {
  cursor: pointer;
}

.wf-aside-row.is-clickable:hover {
  background: var(--hover);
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
  min-width: 0;
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}

.wf-aside-row-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  margin: var(--sp-2) var(--sp-3) 0;
  padding: 8px;
  border-radius: var(--r-sm);
  border: 1px solid var(--warn, #d97706);
  background: rgba(245, 158, 11, 0.08);
  font-size: var(--fs-xs);
}

.wf-aside-error {
  color: var(--danger, #f87171);
  font-size: var(--fs-xs);
  padding: var(--sp-2) var(--sp-3) 0;
}
</style>
