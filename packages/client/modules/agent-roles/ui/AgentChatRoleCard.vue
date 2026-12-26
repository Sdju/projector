<script setup lang="ts">
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiEditorCard, type EditorCardTab } from "../../ui/UiEditorCard/index.ts";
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
const tabs = computed<EditorCardTab[]>(() => {
  const list: EditorCardTab[] = [
    { id: "profile", label: "Профиль" },
    { id: "prompt", label: "Промпт", dot: Boolean(draft.prompt.trim()) },
    { id: "agent", label: "Агент и модель" },
    { id: "resources", label: "Навыки и MCP", meta: resourceSummary.value || undefined },
  ];
  if (props.botTab) list.push({ id: "bot", label: "Бот", dot: props.botActive });
  return list;
});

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
  <UiEditorCard
    class="role"
    :data-role-id="role.id"
    :title="draft.name.trim() || role.name"
    :dirty="dirty"
    :busy="busy"
    :error="error"
    :tabs="tabs"
    :active-tab="activeTab"
    tabs-label="Разделы настроек роли"
    duplicate-title="Создать копию роли"
    remove-title="Удалить роль"
    @update:active-tab="activeTab = $event as EditorTab"
    @save="save"
    @revert="revert"
    @duplicate="duplicate"
    @remove="remove"
  >
    <template #avatar>
      <RoleAvatar
        :avatar="draft.avatar"
        :name="previewTitle"
        :fallback-icon="currentAgent?.icon"
        :size="40"
      />
    </template>

    <template #badges>
      <UiBadge v-if="botActive" tone="neutral">бот</UiBadge>
      <UiBadge v-if="botPaused" tone="warning">на паузе</UiBadge>
      <UiBadge v-if="role.builtin" tone="neutral">встроенная</UiBadge>
    </template>

    <template #subtitle>
      <span v-if="draft.displayName.trim() && draft.displayName.trim() !== draft.name.trim()">
        В чате: {{ draft.displayName.trim() }} ·
      </span>
      <span>{{ currentAgent?.title ?? draft.agent }}</span>
      <span v-if="draft.template"> · шаблон</span>
    </template>

    <AgentRoleProfileTab
      v-if="activeTab === 'profile'"
      :draft="draft"
      :preview-title="previewTitle"
      :fallback-icon="currentAgent?.icon"
      :busy="busy"
    />
    <AgentRolePromptTab v-else-if="activeTab === 'prompt'" :draft="draft" :busy="busy" />
    <AgentRoleAgentTab
      v-else-if="activeTab === 'agent'"
      :draft="draft"
      :agents="agents"
      :routers="routers"
      :controls="controls"
      :loading="loading"
      :error="error"
      :busy="busy"
    />
    <AgentRoleResourcesTab
      v-else-if="activeTab === 'resources'"
      :draft="draft"
      :resources="resources"
      :resources-loading="resourcesLoading"
      :busy="busy"
    />
    <slot
      v-else-if="activeTab === 'bot' && botTab"
      name="bot-tab"
      :role="role"
      :save-role="saveIfDirty"
    />

    <template #footer>
      <template v-if="botActive">
        Для обычных чатов роль применяется снимком при создании чата. Правки этой роли автоматически
        обновляют привязанного бота.
      </template>
      <template v-else>
        Роль применяется при создании нового чата и сохраняется снимком — правка роли не меняет уже
        начатые чаты.
      </template>
    </template>
  </UiEditorCard>
</template>
