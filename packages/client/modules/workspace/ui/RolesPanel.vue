<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { UiSidebarHeader } from "../../sidebar/index.ts";
import UiSidebarSearch from "../../../common/ui/UiSidebarSearch.vue";
import {
  chatTabCommand,
  fetchRecentChats,
  forgetChat,
  type AgentRecentChat,
} from "../../agent-core/index.ts";
import { agentBotGroupsCatalog, loadBotGroups, loadBots } from "../../agent-bots/index.ts";
import { loadChatRoles, RoleAvatar, type ChatRoleListItem } from "../../agent-roles/index.ts";
import {
  botAllowsProject,
  groupAllowsProject,
  type AgentBot,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { appSettingsSection } from "../../settings/index.ts";
import { buildRolePanelGroups, type DeletedRoleGroup } from "../lib/roles-panel.ts";
import RoleBotGroupsSection from "./RoleBotGroupsSection.vue";
import RoleBotHomeList from "./RoleBotHomeList.vue";
import RoleBotRow from "./RoleBotRow.vue";
import RoleChatList from "./RoleChatList.vue";
import DeletedRoleGroupView from "./DeletedRoleGroup.vue";

const props = defineProps<{
  projectId: string;
  selected: boolean;
  executeCommand?: (id: string, args?: unknown) => Promise<unknown>;
}>();
const emit = defineEmits<{ command: [id: string, args?: unknown] }>();

const roles = ref<ChatRoleListItem[]>([]);
const bots = ref<AgentBot[]>([]);
const recentChats = ref<AgentRecentChat[]>([]);
const loading = ref(false);
const error = ref("");
const query = ref("");
const expanded = ref<Record<string, boolean>>({});

async function refresh() {
  if (!props.projectId) {
    roles.value = [];
    bots.value = [];
    recentChats.value = [];
    return;
  }
  loading.value = true;
  error.value = "";
  try {
    const [loadedRoles, loadedChats, loadedBots] = await Promise.all([
      loadChatRoles(props.projectId),
      fetchRecentChats(props.projectId, undefined, { limit: 200 }),
      loadBots(true).catch(() => [] as AgentBot[]),
      loadBotGroups(true).catch(() => []),
    ]);
    roles.value = loadedRoles;
    recentChats.value = loadedChats;
    bots.value = loadedBots.filter((bot) => botAllowsProject(bot, props.projectId));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось загрузить роли";
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.projectId,
  () => {
    expanded.value = {};
    void refresh();
  },
);
watch(
  () => props.selected,
  (selected) => {
    if (selected) void refresh();
  },
);
onMounted(() => {
  if (props.selected) void refresh();
});

const needle = computed(() => query.value.trim().toLocaleLowerCase());
const sections = computed(() =>
  buildRolePanelGroups(roles.value, recentChats.value, query.value, bots.value),
);
const botEntries = computed(() => sections.value.botEntries);
const roleEntries = computed(() => sections.value.roleEntries);
const deletedRoleGroups = computed(() => sections.value.deletedRoleGroups);
const plainChats = computed(() => sections.value.plainChats);
const projectGroups = computed(() =>
  agentBotGroupsCatalog.value.filter((g) => groupAllowsProject(g, props.projectId)),
);
const totalCount = computed(() => {
  const groups = needle.value
    ? projectGroups.value.filter((g) => g.name.toLocaleLowerCase().includes(needle.value)).length
    : projectGroups.value.length;
  return groups + botEntries.value.length + roleEntries.value.length;
});
const isEmpty = computed(
  () =>
    !projectGroups.value.length &&
    !botEntries.value.length &&
    !roles.value.length &&
    !deletedRoleGroups.value.length &&
    !plainChats.value.length,
);

const isExpanded = (key: string, defaultOpen = false) =>
  needle.value ? true : (expanded.value[key] ?? defaultOpen);
const toggleGroup = (key: string, defaultOpen = false) => {
  expanded.value = { ...expanded.value, [key]: !isExpanded(key, defaultOpen) };
};

const isRoleOpen = (entry: (typeof roleEntries.value)[number]) =>
  isExpanded(entry.role.id, entry.totalChats > 0 || entry.bots.length > 0);
const toggleRole = (entry: (typeof roleEntries.value)[number]) =>
  toggleGroup(entry.role.id, entry.totalChats > 0 || entry.bots.length > 0);
const openBotHome = (botId: string) => emit("command", "ide.agent.bot.open", { bot: botId });
const editBot = (botId: string) => emit("command", "ide.agent.bot.edit", { bot: botId });
const openBotGroup = (groupId: string) =>
  emit("command", "ide.agent.botGroup.open", { group: groupId });
const openRoleChat = (roleId: string) => emit("command", "ide.agent.role.open", { role: roleId });
const editRole = (roleId: string) => emit("command", "ide.agent.role.edit", { role: roleId });

function openRoleSettings() {
  appSettingsSection.value = "agent-roles";
  emit("command", "ide.workbench.settings.open");
}

function openRecent(chat: AgentRecentChat) {
  const action = chatTabCommand(props.projectId, chat.chat, chat.title, chat.role, chat.backend);
  if (!action) return;
  emit("command", action.command, action.args);
}

async function removeRecent(chat: AgentRecentChat) {
  try {
    await forgetChat(props.projectId, chat.chat);
    recentChats.value = recentChats.value.filter((item) => item.chat !== chat.chat);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось удалить чат";
  }
}

async function removeDeletedRole(group: DeletedRoleGroup) {
  error.value = "";
  try {
    await Promise.all(group.chats.map((chat) => forgetChat(props.projectId, chat.chat)));
    const removed = new Set(group.chats.map((chat) => chat.chat));
    recentChats.value = recentChats.value.filter((chat) => !removed.has(chat.chat));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось удалить историю роли";
  }
}

defineExpose({ refresh, refreshing: loading });
</script>

<template>
  <div class="roles-panel">
    <UiSidebarHeader title="Роли и боты" :count="totalCount || undefined">
      <template #actions>
        <UiButton
          shape="icon"
          size="sm"
          title="Настройки ролей и ботов"
          aria-label="Настройки ролей и ботов"
          @click="openRoleSettings"
        >
          <ProjectorIcon name="settings" aria-hidden="true" />
        </UiButton>
      </template>
    </UiSidebarHeader>

    <UiSidebarSearch
      v-if="totalCount > 3 || recentChats.length > 5"
      v-model="query"
      placeholder="Поиск ролей, ботов и чатов…"
      aria-label="Поиск ролей, ботов и чатов"
    />

    <UiMessage v-if="error" tone="danger" size="xs" flush class="error-box" role="alert">
      {{ error }}
    </UiMessage>

    <div class="body">
      <UiLoader v-if="loading && !totalCount && !recentChats.length" size="sm" align="center">
        Загружаю роли и ботов…
      </UiLoader>

      <div v-else-if="isEmpty" class="empty">
        <p>
          Ролей и ботов пока нет. Создайте роль для чатов или постоянного бота с памятью и
          расписаниями.
        </p>
        <UiButton appearance="solid" size="sm" @click="openRoleSettings">
          Настроить роли и ботов
        </UiButton>
      </div>

      <template v-else>
        <RoleBotGroupsSection
          :project-id="projectId"
          :bots="bots"
          :query="query"
          :execute-command="executeCommand"
          @open="openBotGroup"
        />

        <RoleBotRow
          v-for="entry in botEntries"
          :key="entry.bot.id"
          :entry="entry"
          @open="openBotHome"
          @edit="editBot"
        />

        <section v-for="entry in roleEntries" :key="entry.role.id" class="role-group">
          <div class="role-row">
            <button
              type="button"
              class="role-toggle"
              :aria-expanded="isRoleOpen(entry)"
              @click="toggleRole(entry)"
            >
              <ProjectorIcon
                :name="isRoleOpen(entry) ? 'chevron-down' : 'chevron-right'"
                class="chev"
                aria-hidden="true"
              />
              <RoleAvatar
                :avatar="entry.role.avatar"
                :name="entry.title"
                :fallback-icon="entry.agent?.icon"
                :size="24"
              />
              <span class="role-copy">
                <span class="role-name-row">
                  <span class="role-name">{{ entry.title }}</span>
                  <UiBadge v-if="entry.bots.length" tone="neutral">
                    {{ entry.bots.some((item) => !item.bot.projectId) ? "бот · все" : "бот" }}
                  </UiBadge>
                  <UiBadge
                    v-if="entry.bots.length && entry.bots.every((item) => item.bot.paused)"
                    tone="warning"
                  >
                    пауза
                  </UiBadge>
                  <UiBadge v-if="entry.role.source === 'project'" tone="neutral">проект</UiBadge>
                </span>
                <span class="role-meta">
                  {{ entry.agent?.title ?? "Агент недоступен" }}
                  <template v-if="entry.totalChats"> · {{ entry.totalChats }}</template>
                </span>
              </span>
            </button>
            <div class="role-btns">
              <button
                type="button"
                class="mini-btn"
                :disabled="!entry.agent && !entry.role.routerId"
                :title="`Новый чат: ${entry.title}`"
                :aria-label="`Новый чат: ${entry.title}`"
                data-command="ide.agent.role.open"
                @click="openRoleChat(entry.role.id)"
              >
                <ProjectorIcon name="plus" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="mini-btn"
                :title="`Настроить «${entry.title}»`"
                :aria-label="`Настроить «${entry.title}»`"
                data-command="ide.agent.role.edit"
                @click="editRole(entry.role.id)"
              >
                <ProjectorIcon name="settings-2" aria-hidden="true" />
              </button>
            </div>
          </div>

          <template v-if="isRoleOpen(entry)">
            <RoleBotHomeList :bots="entry.bots" @open="openBotHome" />

            <RoleChatList
              :chats="entry.chats"
              :show-start="!entry.chats.length && !entry.bots.length"
              :start-disabled="!entry.agent && !entry.role.routerId"
              @open="openRecent"
              @remove="removeRecent"
              @start="openRoleChat(entry.role.id)"
            />
          </template>
        </section>

        <DeletedRoleGroupView
          v-for="group in deletedRoleGroups"
          :key="`deleted:${group.roleId}`"
          :group="group"
          :expanded="isExpanded(`deleted:${group.roleId}`, false)"
          @toggle="toggleGroup(`deleted:${group.roleId}`, false)"
          @open="openRecent"
          @remove="removeRecent"
          @remove-history="removeDeletedRole(group)"
        />

        <section v-if="plainChats.length" class="role-group plain-group">
          <div class="role-row">
            <button
              type="button"
              class="role-toggle"
              :aria-expanded="isExpanded('plain', !roles.length)"
              @click="toggleGroup('plain', !roles.length)"
            >
              <ProjectorIcon
                :name="isExpanded('plain', !roles.length) ? 'chevron-down' : 'chevron-right'"
                class="chev"
                aria-hidden="true"
              />
              <span class="plain-icon" aria-hidden="true">
                <ProjectorIcon name="messages-square" />
              </span>
              <span class="role-copy">
                <span class="role-name">Без роли</span>
                <span class="role-meta">{{ plainChats.length }}</span>
              </span>
            </button>
          </div>
          <RoleChatList
            v-if="isExpanded('plain', !roles.length)"
            :chats="plainChats"
            @open="openRecent"
            @remove="removeRecent"
          />
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.roles-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.error-box {
  margin: var(--sp-2);
}
.body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  scrollbar-width: none;
  padding: var(--sp-2) 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}
.body::-webkit-scrollbar {
  display: none;
}
.empty {
  display: grid;
  gap: var(--sp-3);
  justify-items: start;
  padding: var(--sp-3);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
}
.empty p {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.role-group {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.plain-group:not(:first-child) {
  margin-top: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
.role-row {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 4px;
  border-radius: var(--r-sm);
}
.role-row:hover {
  background: var(--bg-3);
}
.role-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 5px var(--sp-1);
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.chev {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--faint);
}
.plain-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--muted);
}
.plain-icon svg {
  width: 13px;
  height: 13px;
}
.role-copy {
  min-width: 0;
  display: grid;
  gap: 1px;
}
.role-name-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.role-name,
.role-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.role-name {
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
.role-meta {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.role-btns {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  flex-shrink: 0;
}
.mini-btn {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  padding: 0;
}
.mini-btn:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line);
  background: var(--bg-2);
}
.mini-btn svg {
  width: 13px;
  height: 13px;
}
</style>
