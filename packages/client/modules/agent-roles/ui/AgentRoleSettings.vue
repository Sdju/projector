<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiSettingsSection from "../../../common/ui/UiSettingsSection.vue";
import AgentChatRoleCard from "./AgentChatRoleCard.vue";
import AgentRolesOverview from "./AgentRolesOverview.vue";
import AgentServiceRoleCard from "./AgentServiceRoleCard.vue";
import { computed, onMounted, ref, watch } from "vue";
import {
  COMMIT_MESSAGE_ROLE,
  DEFAULT_COMMIT_MESSAGE_PROMPT,
  type AgentRole,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { focusedRoleId } from "../model/nav.ts";
import { useAgentRoleSettings } from "../model/roles.ts";
import { roleResources } from "../model/resources.ts";
import { canResetServiceRole } from "../model/service-role.ts";

const props = defineProps<{
  /** Role selected from the SettingsSidebar navigation; absent on the overview page. */
  roleId?: string;
  /** Navigates to a role page or back to the overview in SettingsSidebar. */
  onOpen?: (id?: string) => void;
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
const drafts = ref<Record<string, string>>({});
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

const providerOf = (role: { id: string; selection?: Record<string, string> }) =>
  drafts.value[role.id] ?? role.selection?.provider ?? "";

const promptOf = (role: { id: string; prompt?: string }) =>
  prompts.value[role.id] ??
  role.prompt ??
  (role.id === COMMIT_MESSAGE_ROLE ? DEFAULT_COMMIT_MESSAGE_PROMPT : "");

function choose(role: { id: string }, provider: string) {
  drafts.value = { ...drafts.value, [role.id]: provider };
}

function editPrompt(role: { id: string }, prompt: string) {
  prompts.value = { ...prompts.value, [role.id]: prompt };
}

function canReset(role: AgentRoleView) {
  return canResetServiceRole(role, drafts.value, prompts.value);
}

function clearServiceDraft(role: { id: string }) {
  delete drafts.value[role.id];
  delete prompts.value[role.id];
}

async function saveServiceRole(role: { id: string }) {
  await setService(role.id, providerOf(role), prompts.value[role.id])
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

async function saveChatRole(role: { id: string }, value: Parameters<typeof saveChat>[1]) {
  await saveChat(role.id, value).catch(() => undefined);
}

async function removeChatRole(role: { id: string }) {
  await removeChat(role.id).catch(() => undefined);
  openRole(undefined);
}

onMounted(() => void load().catch(() => undefined));
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <template v-if="selectedRole && selectedRole.kind === 'chat'">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          Все роли
        </UiButton>
      </div>
      <AgentChatRoleCard
        :key="selectedRole.id"
        :role="selectedRole"
        :agents="agents"
        :controls-for="controlsFor"
        :resources-for="roleResources"
        :busy="busy === selectedRole.id"
        @save="(value) => saveChatRole(selectedRole!, value)"
        @duplicate="duplicateChatRole"
        @remove="removeChatRole(selectedRole!)"
      />
    </template>

    <template v-else-if="selectedRole && selectedRole.kind === 'service'">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          Все роли
        </UiButton>
      </div>
      <AgentServiceRoleCard
        :key="selectedRole.id"
        :role="selectedRole"
        :busy="busy === selectedRole.id"
        :provider="providerOf(selectedRole)"
        :prompt="promptOf(selectedRole)"
        :model-options="modelOptions"
        :media-options="selectedRole.media ? mediaOptionsFor(selectedRole) : []"
        :listener="listener"
        :can-reset="canReset(selectedRole)"
        @provider="choose(selectedRole, $event)"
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
        :file="file"
        :busy="busy"
        :drafts="drafts"
        :listener="listener"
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
