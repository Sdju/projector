<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiSettingsSection from "../../../common/ui/UiSettingsSection.vue";
import AgentPresetCard from "./AgentPresetCard.vue";
import { computed, ref, watch } from "vue";
import { useAgentPresetSettings } from "../model/settings.ts";
import {
  listPresetCanvases,
  listPresetWorkflows,
  type PresetCanvasSummary,
  type PresetWorkflowOption,
} from "../api.ts";
import type { AgentPresetDraft } from "@ai-projector/core/modules/agent-preset/index.ts";

const props = defineProps<{
  project?: { id: string };
  /** Preset selected from SettingsSidebar navigation; absent on the overview page. */
  presetId?: string;
  /** Navigates to a preset page or back to the overview in SettingsSidebar. */
  onOpen?: (id?: string) => void;
}>();

const isProject = computed(() => !!props.project?.id);
const {
  presets,
  trusted,
  exists,
  file,
  problem,
  busy,
  error,
  load,
  create,
  save,
  remove,
  trust,
  commands,
} = useAgentPresetSettings({ projectId: () => props.project?.id ?? "" });
const activate = () => commands.scope.activate();

const localPresetId = ref("");
const availableWorkflows = ref<PresetWorkflowOption[]>([]);
const availableCanvases = ref<PresetCanvasSummary[]>([]);
const activePresetId = computed(() =>
  props.onOpen ? (props.presetId ?? "") : localPresetId.value,
);
const selectedPreset = computed(() =>
  presets.value.find((preset) => preset.id === activePresetId.value),
);

function openPreset(id?: string) {
  if (props.onOpen) props.onOpen(id);
  else localPresetId.value = id ?? "";
}

watch(
  () => props.project?.id,
  (projectId) => {
    localPresetId.value = "";
    void load().catch(() => undefined);
    void listPresetWorkflows(projectId).then((items) => {
      availableWorkflows.value = items;
    });
    if (projectId) {
      void listPresetCanvases(projectId).then((items) => {
        availableCanvases.value = items;
      });
    } else availableCanvases.value = [];
  },
  { immediate: true },
);

async function addPreset(initial?: AgentPresetDraft) {
  const before = new Set(presets.value.map((item) => item.id));
  await create(initial).catch(() => undefined);
  const created = presets.value.find((item) => !before.has(item.id));
  if (created) openPreset(created.id);
}

async function savePreset(id: string, value: AgentPresetDraft) {
  await save(id, value).catch(() => undefined);
}

async function removePreset(id: string) {
  await remove(id).catch(() => undefined);
  openPreset(undefined);
}

async function setTrust(value: boolean) {
  await trust(value).catch(() => undefined);
}
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error" class="agent-presets">
    <template v-if="selectedPreset">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openPreset(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          {{ isProject ? "Все пресеты проекта" : "Все пресеты" }}
        </UiButton>
        <span v-if="isProject && exists && !trusted" class="untrusted">файл не доверен</span>
      </div>
      <AgentPresetCard
        :key="selectedPreset.id"
        :preset="selectedPreset"
        :workflows="availableWorkflows"
        :canvases="availableCanvases"
        :busy="busy === selectedPreset.id"
        @save="(value) => savePreset(selectedPreset!.id, value)"
        @duplicate="(value) => addPreset(value)"
        @remove="removePreset(selectedPreset!.id)"
      />
    </template>

    <template v-else>
      <div class="head">
        <UiInline wrap :gap="2">
          <span class="file">{{
            file || (isProject ? ".projector/presets.json" : "agent/presets.json")
          }}</span>
          <template v-if="isProject">
            <span v-if="trusted" class="trusted">доверено</span>
            <span v-else-if="exists" class="untrusted">не доверено</span>
            <span v-else class="untrusted">файла ещё нет</span>
          </template>
        </UiInline>
        <UiInline :gap="2">
          <template v-if="isProject">
            <UiButton
              v-if="exists && !trusted"
              appearance="solid"
              size="sm"
              :busy="busy === 'trust'"
              :disabled="!!problem"
              @click="setTrust(true)"
              >Доверять</UiButton
            >
            <UiButton
              v-else-if="trusted"
              appearance="outline"
              size="sm"
              :busy="busy === 'trust'"
              @click="setTrust(false)"
              >Отозвать доверие</UiButton
            >
          </template>
          <UiButton
            appearance="solid"
            size="sm"
            :busy="busy === 'new'"
            :disabled="!!busy"
            @click="addPreset()"
          >
            <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
            Добавить пресет
          </UiButton>
        </UiInline>
      </div>

      <UiMessage v-if="problem" tone="danger" size="xs" flush role="alert">{{ problem }}</UiMessage>
      <UiMessage
        v-else-if="isProject && exists && !trusted"
        tone="muted"
        variant="note"
        size="xs"
        flush
      >
        Пресеты из этого файла не появляются на стартовом экране. Проверьте файл и выдайте доверие.
      </UiMessage>

      <p v-if="!presets.length && !problem" class="empty">
        Пресетов пока нет. Пресет агента появится на пустом чате; пресет workflow — в меню «Новая
        сессия» и в панели Workflows.
      </p>

      <div v-else-if="presets.length" class="preset-grid">
        <button
          v-for="preset in presets"
          :key="preset.id"
          type="button"
          class="preset-tile"
          @click="openPreset(preset.id)"
        >
          <span
            class="tile-icon"
            :class="{ form: !!preset.form || !!preset.workflowId }"
            aria-hidden="true"
          >
            <ProjectorIcon
              :name="preset.workflowId ? 'waypoints' : preset.form ? 'layout-template' : 'sparkles'"
            />
          </span>
          <span class="tile-copy">
            <span class="tile-title-row">
              <span class="tile-title">{{ preset.title || "Без названия" }}</span>
              <UiBadge v-if="preset.workflowId" tone="info">workflow</UiBadge>
              <UiBadge :tone="preset.form ? 'info' : 'neutral'">{{
                preset.form ? "форма" : "текст"
              }}</UiBadge>
            </span>
            <span class="tile-sub">{{
              preset.description ||
              (preset.workflowId ? `Workflow: ${preset.workflowId}` : preset.prompt || "Форма")
            }}</span>
          </span>
          <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
        </button>
      </div>

      <UiHint>
        {{
          isProject
            ? "Новый файл, созданный здесь или агентом, доверяется автоматически. Правка доверенного файла сохраняет доверие; изменения файла извне требуют выдать его заново."
            : "Личные пресеты доступны во всех проектах. Пресет агента — на пустом чате; пресет workflow — в «Новая сессия» и в панели Workflows."
        }}
      </UiHint>
    </template>
  </UiSettingsSection>
</template>

<style scoped>
.crumb-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-3);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.file {
  min-width: 0;
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  overflow-wrap: anywhere;
}
.trusted {
  color: var(--run);
  font-size: var(--fs-2xs);
}
.untrusted {
  color: var(--warn);
  font-size: var(--fs-2xs);
}
.empty {
  margin: 0;
  padding: var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
  color: var(--muted);
  font-size: var(--fs-xs);
  text-align: center;
}
.preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: var(--sp-2);
}
.preset-tile {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.preset-tile:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.tile-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
}
.tile-icon.form {
  background: color-mix(in srgb, var(--info, #3b82f6) 14%, var(--bg-2));
  border-color: color-mix(in srgb, var(--info, #3b82f6) 38%, var(--line));
  color: var(--info, #3b82f6);
}
.tile-icon svg {
  width: 16px;
  height: 16px;
}
.tile-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.tile-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tile-title,
.tile-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tile-title {
  font-size: var(--fs-xs);
  font-weight: 600;
}
.tile-sub {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.tile-chev {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--faint);
}
</style>
