<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiButton } from "../../ui/UiButton/index.ts";
import { UiSettingsSection } from "../../ui/UiSettingsSection/index.ts";
import AgentChatRoleCard from "./AgentChatRoleCard.vue";
import AgentRolesOverview, { type RoleBotSummary } from "./AgentRolesOverview.vue";
import AgentServiceRoleCard from "./AgentServiceRoleCard.vue";
import { computed, onMounted, ref, watch } from "vue";
import {
  COMMIT_MESSAGE_ROLE,
  DEFAULT_COMMIT_MESSAGE_PROMPT,
  type AgentRole,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { loadAgentRouters } from "../../agent-routers/index.ts";
import { focusedRoleId } from "../model/nav.ts";
import { useAgentRoleSettings } from "../model/roles.ts";
import { roleResources } from "../model/resources.ts";
import { canResetServiceRole } from "../model/service-role.ts";
import { serviceRoleTarget, type AgentTargetValue } from "../model/target-select.ts";

const props = defineProps<{
  /** Role selected from the SettingsSidebar navigation; absent on the overview page. */
  roleId?: string;
  /** Navigates to a role page or back to the overview in SettingsSidebar. */
  onOpen?: (id?: string) => void;
  /** Enables the "Бот" tab inside chat role cards (content supplied via #bot-tab slot). */
  botTab?: boolean;
  /** Bot badges indexed by chat role id. */
  botByRole?: Record<string, RoleBotSummary>;
  /** Initial tab to open in the chat role card. */
  initialTab?: "profile" | "prompt" | "agent" | "resources" | "bot";
  /** Invoked after a chat role is saved so linked bot views can refresh. */
  onRoleSaved?: (roleId: string) => void;
  /** Label for the back button when embedded in unified settings. */
  backLabel?: string;
}>();

const {
  roles,
  serviceRoles,
  chatRoles,
  agents,
  file,
  modelOptions,
  mediaOptionsFor,
  listener,
  controlsFor,
  busy,
  error,
  load,
  setService,
  resetService,
  createChat,
  saveChat,
  removeChat,
  commands,
} = useAgentRoleSettings();
const activate = () => commands.scope.activate();

/** Fallback selection when mounted standalone without SettingsWorkbench navigation. */
const localRoleId = ref("");
const drafts = ref<Record<string, AgentTargetValue>>({});
const routers = ref<AgentRouter[]>([]);
const listenerLanguage = ref<string>();
const prompts = ref<Record<string, string>>({});

const activeRoleId = computed(() => (props.onOpen ? (props.roleId ?? "") : localRoleId.value));
const selectedRole = computed(() => roles.value.find((role) => role.id === activeRoleId.value));

function openRole(id?: string) {
  if (props.onOpen) props.onOpen(id);
  else localRoleId.value = id ?? "";
}

watch(
  [roles, focusedRoleId],
  () => {
    if (focusedRoleId.value && roles.value.some((role) => role.id === focusedRoleId.value)) {
      const id = focusedRoleId.value;
      focusedRoleId.value = "";
      openRole(id);
    }
  },
  { immediate: true },
);

const targetOf = (role: { id: string; routerId?: string; selection?: Record<string, string> }) =>
  drafts.value[role.id] ?? serviceRoleTarget(role);

const promptOf = (role: { id: string; prompt?: string }) =>
  prompts.value[role.id] ??
  role.prompt ??
  (role.id === COMMIT_MESSAGE_ROLE ? DEFAULT_COMMIT_MESSAGE_PROMPT : "");

function choose(role: { id: string }, target: AgentTargetValue) {
  drafts.value = { ...drafts.value, [role.id]: target };
}

function editPrompt(role: { id: string }, prompt: string) {
  prompts.value = { ...prompts.value, [role.id]: prompt };
}

function canReset(role: AgentRoleView) {
  return (
    (role.id === "listener" && (!!role.language || listenerLanguage.value !== undefined)) ||
    canResetServiceRole(role, drafts.value, prompts.value)
  );
}

function clearServiceDraft(role: { id: string }) {
  delete drafts.value[role.id];
  if (role.id === "listener") listenerLanguage.value = undefined;
  delete prompts.value[role.id];
}

async function saveServiceRole(role: {
  id: string;
  routerId?: string;
  selection?: Record<string, string>;
}) {
  const target = targetOf(role);
  await setService(
    role.id,
    target.kind === "model" ? target.value : "",
    prompts.value[role.id],
    role.id === "listener" ? listenerLanguage.value : undefined,
    target.kind === "router" ? target.id : "",
  )
    .then(() => clearServiceDraft(role))
    .catch(() => undefined);
}

async function resetServiceRole(role: { id: string }) {
  await resetService(role.id)
    .then(() => clearServiceDraft(role))
    .catch(() => undefined);
}

async function addChatRole() {
  const created = await createChat().catch(() => undefined);
  if (created) openRole(created.id);
}

async function duplicateChatRole(value: Partial<AgentRole>) {
  const created = await createChat(value).catch(() => undefined);
  if (created) openRole(created.id);
}

async function saveChatRole(
  role: { id: string },
  value: Parameters<typeof saveChat>[1],
): Promise<boolean> {
  try {
    await saveChat(role.id, value);
    props.onRoleSaved?.(role.id);
    return true;
  } catch {
    return false;
  }
}

async function removeChatRole(role: { id: string }) {
  await removeChat(role.id).catch(() => undefined);
  openRole(undefined);
}

onMounted(() => {
  void load().catch(() => undefined);
  void loadAgentRouters()
    .then((data) => {
      routers.value = data.routers;
    })
    .catch(() => undefined);
});
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <template v-if="selectedRole && selectedRole.kind === 'chat'">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          {{ backLabel || "Все роли" }}
        </UiButton>
      </div>
      <AgentChatRoleCard
        :key="selectedRole.id"
        :role="selectedRole"
        :agents="agents"
        :controls-for="controlsFor"
        :resources-for="roleResources"
        :busy="busy === selectedRole.id"
        :bot-tab="botTab"
        :bot-active="Boolean(botByRole?.[selectedRole.id])"
        :bot-paused="Boolean(botByRole?.[selectedRole.id]?.paused)"
        :initial-tab="initialTab"
        :save-role="(value) => saveChatRole(selectedRole!, value)"
        @save="(value) => saveChatRole(selectedRole!, value)"
        @duplicate="duplicateChatRole"
        @remove="removeChatRole(selectedRole!)"
      >
        <template #bot-tab="slotProps">
          <slot name="bot-tab" v-bind="slotProps" />
        </template>
      </AgentChatRoleCard>
    </template>

    <template v-else-if="selectedRole && selectedRole.kind === 'service'">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          {{ backLabel || "Все роли" }}
        </UiButton>
      </div>
      <AgentServiceRoleCard
        :key="selectedRole.id"
        :role="selectedRole"
        :busy="busy === selectedRole.id"
        :target="targetOf(selectedRole)"
        :prompt="promptOf(selectedRole)"
        :language="listenerLanguage ?? selectedRole.language ?? ''"
        @language="listenerLanguage = $event"
        :model-options="modelOptions"
        :routers="routers"
        :media-options="selectedRole.media ? mediaOptionsFor(selectedRole) : []"
        :listener="listener"
        :can-reset="canReset(selectedRole)"
        @target="choose(selectedRole, $event)"
        @prompt="editPrompt(selectedRole, $event)"
        @save="saveServiceRole(selectedRole)"
        @reset="resetServiceRole(selectedRole)"
      />
    </template>

    <template v-else>
      <AgentRolesOverview
        :chat-roles="chatRoles"
        :service-roles="serviceRoles"
        :agents="agents"
        :routers="routers"
        :file="file"
        :busy="busy"
        :drafts="drafts"
        :listener="listener"
        :bot-by-role="botByRole"
        @open="openRole"
        @add="addChatRole"
      />
    </template>
  </UiSettingsSection>
</template>

<style scoped>
.crumb-row {
  display: flex;
  align-items: center;
}
.btn-icon {
  width: 13px;
  height: 13px;
}
</style>
