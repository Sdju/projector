<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import RoleAvatar from "./RoleAvatar.vue";
import { computed, onMounted, reactive, ref, watch } from "vue";
import type { ClientAgent } from "../../agents-integration/catalog/index.ts";
import { focusedRoleId, revealFocusedRole } from "../model/nav.ts";
import type { RoleControl } from "../model/roles.ts";
import type { RoleResources } from "../model/resources.ts";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { loadAgentRouters } from "../../agent-routers/index.ts";
import {
  ROLE_LIMITS,
  roleDisplayName,
  type AgentRole,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import {
  adoptRoleDraft,
  createRoleDraft,
  isDraftDirty,
  payloadOfDraft,
  resourceSummaryOf,
} from "../model/role-draft.ts";
import AgentRoleProfileTab from "./AgentRoleProfileTab.vue";
import AgentRolePromptTab from "./AgentRolePromptTab.vue";
import AgentRoleAgentTab from "./AgentRoleAgentTab.vue";
import AgentRoleResourcesTab from "./AgentRoleResourcesTab.vue";

const props = defineProps<{
  role: AgentRoleView;
  agents: ClientAgent[];
  controlsFor: (agent: string) => Promise<RoleControl[]>;
  resourcesFor: () => Promise<RoleResources>;
  busy: boolean;
  botTab?: boolean;
  botActive?: boolean;
  botPaused?: boolean;
  initialTab?: "profile" | "prompt" | "agent" | "resources" | "bot";
  saveRole?: (value: Partial<AgentRole>) => Promise<boolean>;
}>();
const emit = defineEmits<{
  save: [value: Partial<AgentRole>];
  duplicate: [value: Partial<AgentRole>];
  remove: [];
}>();

type EditorTab = "profile" | "prompt" | "agent" | "resources" | "bot";

const activeTab = ref<EditorTab>(
  props.initialTab === "bot" && !props.botTab ? "profile" : (props.initialTab ?? "profile"),
);
const draft = reactive(createRoleDraft());
const controls = ref<RoleControl[]>([]);
const routers = ref<AgentRouter[]>([]);
const resources = ref<RoleResources>({ skills: [], mcp: [] });
const loading = ref(false);
const resourcesLoading = ref(false);
const error = ref("");
const currentAgent = computed(() => props.agents.find((agent) => agent.backend === draft.agent));
const agentAvailable = computed(() => Boolean(currentAgent.value));

function adopt(role: AgentRoleView) {
  adoptRoleDraft(draft, role);
  error.value = "";
}

const dirty = computed(() => isDraftDirty(draft, props.role));
const previewTitle = computed(() =>
  roleDisplayName({
    name: draft.name.trim() || props.role.name,
    displayName: draft.displayName.trim() || undefined,
  }),
);
const resourceSummary = computed(() => resourceSummaryOf(draft));

async function loadControls(agent: string) {
  loading.value = true;
  error.value = "";
  try {
    const choice = await props.controlsFor(agent);
    if (draft.agent === agent && agentAvailable.value) controls.value = choice;
  } catch (cause) {
    controls.value = [];
    error.value = cause instanceof Error ? cause.message : "Не удалось получить настройки агента";
  } finally {
    loading.value = false;
  }
}

async function loadResources() {
  resourcesLoading.value = true;
  try {
    resources.value = await props.resourcesFor();
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Не удалось получить навыки и MCP-серверы";
  } finally {
    resourcesLoading.value = false;
  }
}

watch(() => props.role, adopt, { immediate: true });
watch(
  [() => draft.agent, agentAvailable],
  ([agent, available]) => {
    controls.value = [];
    error.value = "";
    loading.value = false;
    if (available) void loadControls(agent);
  },
  { immediate: true },
);
watch(focusedRoleId, (id) => {
  if (id === props.role.id) void revealFocusedRole(id);
});
watch(
  () => props.initialTab,
  (tab) => {
    if (!tab) return;
    if (tab === "bot" && !props.botTab) return;
    activeTab.value = tab;
  },
);
onMounted(() => {
  void loadResources();
  void loadAgentRouters()
    .then((data) => {
      routers.value = data.routers;
    })
    .catch(() => {});
  void revealFocusedRole(props.role.id);
});

function save() {
  if (!draft.name.trim()) {
    error.value = "Укажите название роли";
    activeTab.value = "profile";
    return;
  }
  emit("save", payloadOfDraft(draft));
}

async function saveIfDirty(): Promise<boolean> {
  if (!dirty.value) return true;
  if (!draft.name.trim()) {
    error.value = "Укажите название роли";
    activeTab.value = "profile";
    return false;
  }
  const payload = payloadOfDraft(draft);
  if (props.saveRole) return props.saveRole(payload);
  emit("save", payload);
  return true;
}

function duplicate() {
  const base = payloadOfDraft(draft);
  emit("duplicate", {
    ...base,
    name: `${base.name || props.role.name} (копия)`.slice(0, ROLE_LIMITS.name),
  });
}

function revert() {
  adopt(props.role);
}

async function remove() {
  if (
    await confirmDialog({
      title: `Удалить роль «${props.role.name}»?`,
      confirmLabel: "Удалить",
      tone: "danger",
    })
  )
    emit("remove");
}
</script>

<template>
  <UiCard as="section" appearance="frame" class="role" :data-role-id="role.id">
    <header class="editor-head">
      <div class="identity">
        <RoleAvatar
          :avatar="draft.avatar"
          :name="previewTitle"
          :fallback-icon="currentAgent?.icon"
          :size="40"
        />
        <div class="identity-copy">
          <div class="title-row">
            <h4>{{ draft.name.trim() || role.name }}</h4>
            <UiBadge v-if="botActive" tone="neutral">бот</UiBadge>
            <UiBadge v-if="botPaused" tone="warning">на паузе</UiBadge>
            <UiBadge v-if="dirty" tone="warning">Не сохранено</UiBadge>
            <UiBadge v-if="role.builtin" tone="neutral">встроенная</UiBadge>
          </div>
          <p class="subtitle">
            <span v-if="draft.displayName.trim() && draft.displayName.trim() !== draft.name.trim()">
              В чате: {{ draft.displayName.trim() }} ·
            </span>
            <span>{{ currentAgent?.title ?? draft.agent }}</span>
            <span v-if="draft.template"> · шаблон</span>
          </p>
        </div>
      </div>
      <UiInline :gap="2" class="head-actions">
        <UiButton appearance="solid" size="sm" :busy="busy" :disabled="busy || !dirty" @click="save"
          >Сохранить</UiButton
        >
        <UiButton
          v-if="dirty"
          appearance="quiet"
          size="sm"
          :disabled="busy"
          title="Отменить несохранённые правки"
          @click="revert"
          >Отменить</UiButton
        >
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          title="Создать копию роли"
          @click="duplicate"
        >
          <ProjectorIcon name="copy" class="btn-icon" aria-hidden="true" />
        </UiButton>
        <UiButton
          appearance="outline"
          size="sm"
          :disabled="busy"
          title="Удалить роль"
          @click="remove"
          >Удалить</UiButton
        >
      </UiInline>
    </header>

    <nav class="tabs" role="tablist" aria-label="Разделы настроек роли">
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'profile'"
        :class="{ active: activeTab === 'profile' }"
        @click="activeTab = 'profile'"
      >
        Профиль
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'prompt'"
        :class="{ active: activeTab === 'prompt' }"
        @click="activeTab = 'prompt'"
      >
        Промпт
        <span v-if="draft.prompt.trim()" class="tab-dot" aria-hidden="true" />
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'agent'"
        :class="{ active: activeTab === 'agent' }"
        @click="activeTab = 'agent'"
      >
        Агент и модель
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'resources'"
        :class="{ active: activeTab === 'resources' }"
        @click="activeTab = 'resources'"
      >
        Навыки и MCP
        <span v-if="resourceSummary" class="tab-meta">{{ resourceSummary }}</span>
      </button>
      <button
        v-if="botTab"
        type="button"
        role="tab"
        class="tab"
        :aria-selected="activeTab === 'bot'"
        :class="{ active: activeTab === 'bot' }"
        @click="activeTab = 'bot'"
      >
        Бот
        <span v-if="botActive" class="tab-dot" aria-hidden="true" />
      </button>
    </nav>

    <div v-if="activeTab === 'profile'" class="tab-pane">
      <AgentRoleProfileTab
        :draft="draft"
        :preview-title="previewTitle"
        :fallback-icon="currentAgent?.icon"
        :busy="busy"
      />
    </div>
    <div v-else-if="activeTab === 'prompt'" class="tab-pane">
      <AgentRolePromptTab :draft="draft" :busy="busy" />
    </div>
    <div v-else-if="activeTab === 'agent'" class="tab-pane">
      <AgentRoleAgentTab
        :draft="draft"
        :agents="agents"
        :routers="routers"
        :controls="controls"
        :loading="loading"
        :error="error"
        :busy="busy"
      />
    </div>
    <div v-else-if="activeTab === 'resources'" class="tab-pane">
      <AgentRoleResourcesTab
        :draft="draft"
        :resources="resources"
        :resources-loading="resourcesLoading"
        :busy="busy"
      />
    </div>
    <div v-else-if="activeTab === 'bot' && botTab" class="tab-pane">
      <slot name="bot-tab" :role="role" :save-role="saveIfDirty" />
    </div>

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <UiHint class="footer-hint">
      <template v-if="botActive">
        Для обычных чатов роль применяется снимком при создании чата. Правки этой роли автоматически
        обновляют привязанного бота.
      </template>
      <template v-else>
        Роль применяется при создании нового чата и сохраняется снимком — правка роли не меняет уже
        начатые чаты.
      </template>
    </UiHint>
  </UiCard>
</template>

<style scoped>
.role {
  display: grid;
  gap: var(--sp-3);
  align-content: start;
}
.editor-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
  padding-bottom: var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.identity {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-width: 0;
  flex: 1;
}
.identity-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
h4 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
}
.subtitle {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.head-actions {
  flex-shrink: 0;
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.tabs {
  display: flex;
  gap: var(--sp-1);
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: var(--sp-2) var(--sp-3);
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.tab:hover {
  color: var(--text);
}
.tab.active {
  color: var(--text);
  border-bottom-color: var(--info, var(--text));
}
.tab-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--info, #3b82f6);
}
.tab-meta {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.tab-pane {
  display: grid;
  gap: var(--sp-3);
}
.footer-hint {
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
</style>
