<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiSettingsSection from "../../../common/ui/UiSettingsSection.vue";
import AgentChatRoleCard from "./AgentChatRoleCard.vue";
import RoleAvatar from "./RoleAvatar.vue";
import { computed, ref, watch } from "vue";
import { clientAgents } from "../../agents-integration/catalog/index.ts";
import { focusedRoleId } from "../model/nav.ts";
import { roleControls } from "../model/roles.ts";
import { roleResources } from "../model/resources.ts";
import { useProjectRoleSettings } from "../model/project-roles.ts";
import { roleDisplayName, type AgentRole } from "@ai-projector/core/modules/agent-role/index.ts";
import type { Project } from "../../project/index.ts";

const props = defineProps<{
  project: Project;
  /** Role selected from the SettingsSidebar navigation; absent on the overview page. */
  roleId?: string;
  /** Navigates to a role page or back to the overview in SettingsSidebar. */
  onOpen?: (id?: string) => void;
}>();

const {
  roles,
  trusted,
  file,
  exists,
  problem,
  busy,
  error,
  load,
  trust,
  create,
  save,
  remove,
  commands,
} = useProjectRoleSettings(() => props.project.id);
const activate = () => commands.scope.activate();
const agents = computed(() => clientAgents());
const projectResources = () => roleResources(props.project.id);

const localRoleId = ref("");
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
watch(
  () => props.project.id,
  () => {
    localRoleId.value = "";
    void load().catch(() => undefined);
  },
  { immediate: true },
);

function agentTitleOf(backend: string): string {
  return agents.value.find((agent) => agent.backend === backend)?.title ?? backend;
}

function agentIconOf(backend: string): string | undefined {
  return agents.value.find((agent) => agent.backend === backend)?.icon;
}

async function addRole(initial?: Partial<AgentRole>) {
  const before = new Set(roles.value.map((role) => role.id));
  const state = await create(initial).catch(() => undefined);
  const created = state?.roles.find((role) => !before.has(role.id));
  if (created) openRole(created.id);
}

async function saveRole(role: { id: string }, value: Partial<AgentRole>) {
  await save(role.id, value).catch(() => undefined);
}

async function removeRole(role: { id: string }) {
  await remove(role.id).catch(() => undefined);
  openRole(undefined);
}

async function setTrust(value: boolean) {
  await trust(value).catch(() => undefined);
}
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error" class="project-roles">
    <template v-if="selectedRole">
      <div class="crumb-row">
        <UiButton appearance="quiet" size="sm" @click="openRole(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          Все роли проекта
        </UiButton>
        <span v-if="exists && !trusted" class="untrusted">файл не доверен</span>
      </div>
      <AgentChatRoleCard
        :key="selectedRole.id"
        :role="selectedRole"
        :agents="agents"
        :controls-for="roleControls"
        :resources-for="projectResources"
        :busy="busy === selectedRole.id"
        @save="(value) => saveRole(selectedRole!, value)"
        @duplicate="(value) => addRole(value)"
        @remove="removeRole(selectedRole!)"
      />
    </template>

    <template v-else>
      <div class="head">
        <UiInline wrap :gap="2">
          <span class="file">{{ file || ".projector/roles.json" }}</span>
          <span v-if="trusted" class="trusted">доверено</span>
          <span v-else-if="exists" class="untrusted">не доверено</span>
          <span v-else class="untrusted">файла ещё нет</span>
        </UiInline>
        <UiInline :gap="2">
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
          <UiButton
            appearance="solid"
            size="sm"
            :busy="busy === 'new'"
            :disabled="!!busy"
            @click="addRole()"
          >
            <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
            Добавить роль
          </UiButton>
        </UiInline>
      </div>

      <UiMessage v-if="problem" tone="danger" size="xs" flush role="alert">{{ problem }}</UiMessage>
      <UiMessage v-else-if="exists && !trusted" tone="muted" variant="note" size="xs" flush>
        Роли из этого файла не открываются в чатах, заданиях и task. Проверьте файл и выдайте
        доверие.
      </UiMessage>

      <p v-if="!roles.length && !problem" class="empty">
        В файле пока нет ролей. Добавьте роль — она появится в навигации слева, в панели ролей и в
        меню «+» после доверия.
      </p>

      <div v-else-if="roles.length" class="role-grid">
        <button
          v-for="role in roles"
          :key="role.id"
          type="button"
          class="role-tile"
          @click="openRole(role.id)"
        >
          <RoleAvatar
            :avatar="role.avatar"
            :name="roleDisplayName(role)"
            :fallback-icon="agentIconOf(role.agent)"
            :size="34"
          />
          <span class="tile-copy">
            <span class="tile-title">{{ roleDisplayName(role) }}</span>
            <span class="tile-sub">{{ agentTitleOf(role.agent) }}</span>
            <span v-if="role.description" class="tile-desc">{{ role.description }}</span>
          </span>
          <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
        </button>
      </div>

      <UiHint>
        Роли проекта действуют только в этом проекте. Доверие привязано к хешу файла; после
        изменения файла его нужно выдать заново.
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
.role-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: var(--sp-2);
}
.role-tile {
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
.role-tile:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.tile-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.tile-title,
.tile-sub,
.tile-desc {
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
.tile-desc {
  font-size: var(--fs-2xs);
  color: var(--faint);
}
.tile-chev {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--faint);
}
</style>
