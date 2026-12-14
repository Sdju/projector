<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiSidebarHeader from "../../../common/ui/UiSidebarHeader.vue";
import UiSidebarSearch from "../../../common/ui/UiSidebarSearch.vue";
import UiTooltip from "../../../common/ui/UiTooltip.vue";
import {
  chatTabCommand,
  fetchRecentChats,
  forgetChat,
  type AgentRecentChat,
} from "../../agent-core/index.ts";
import { loadChatRoles, RoleAvatar, type ChatRoleListItem } from "../../agent-roles/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import { appSettingsSection } from "../../settings/index.ts";
import {
  roleDisplayName,
  type AgentRoleAvatar,
} from "@ai-projector/core/modules/agent-role/index.ts";

const props = defineProps<{
  projectId: string;
  selected: boolean;
}>();
const emit = defineEmits<{ command: [id: string, args?: unknown] }>();

const roles = ref<ChatRoleListItem[]>([]);
const recentChats = ref<AgentRecentChat[]>([]);
const loading = ref(false);
const error = ref("");
const query = ref("");
const expanded = ref<Record<string, boolean>>({});

interface DeletedRoleGroup {
  roleId: string;
  title: string;
  name: string;
  avatar?: AgentRoleAvatar;
  chats: AgentRecentChat[];
}

async function refresh() {
  if (!props.projectId) {
    roles.value = [];
    recentChats.value = [];
    return;
  }
  loading.value = true;
  error.value = "";
  try {
    const [loadedRoles, loadedChats] = await Promise.all([
      loadChatRoles(props.projectId),
      fetchRecentChats(props.projectId, undefined, { limit: 200 }),
    ]);
    roles.value = loadedRoles;
    recentChats.value = loadedChats;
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

const chatsByRole = computed(() => {
  const map = new Map<string, AgentRecentChat[]>();
  for (const chat of recentChats.value) {
    const key = chat.role?.roleId ?? "";
    const list = map.get(key) ?? [];
    list.push(chat);
    map.set(key, list);
  }
  return map;
});

const needle = computed(() => query.value.trim().toLocaleLowerCase());

const roleEntries = computed(() =>
  roles.value
    .map((role) => {
      const agent = clientAgentByBackend(role.agent);
      const title = roleDisplayName(role);
      const allChats = chatsByRole.value.get(role.id) ?? [];
      const q = needle.value;
      const roleMatches =
        !q ||
        title.toLocaleLowerCase().includes(q) ||
        role.name.toLocaleLowerCase().includes(q) ||
        (role.description ?? "").toLocaleLowerCase().includes(q);
      const chats =
        q && !roleMatches
          ? allChats.filter((chat) => chat.title.toLocaleLowerCase().includes(q))
          : allChats;
      return {
        role,
        agent,
        title,
        chats,
        totalChats: allChats.length,
        visible: roleMatches || chats.length > 0,
      };
    })
    .filter((entry) => entry.visible),
);

const deletedRoleGroups = computed<DeletedRoleGroup[]>(() => {
  const activeIds = new Set(roles.value.map((role) => role.id));
  const groups = new Map<string, DeletedRoleGroup>();
  for (const chat of recentChats.value) {
    if (!chat.role || activeIds.has(chat.role.roleId)) continue;
    const existing = groups.get(chat.role.roleId);
    if (existing) {
      existing.chats.push(chat);
    } else {
      groups.set(chat.role.roleId, {
        roleId: chat.role.roleId,
        title: roleDisplayName(chat.role),
        name: chat.role.name,
        avatar: chat.role.avatar,
        chats: [chat],
      });
    }
  }
  const q = needle.value;
  return [...groups.values()]
    .map((group) => ({
      ...group,
      chats: q
        ? group.chats.filter(
            (chat) =>
              chat.title.toLocaleLowerCase().includes(q) ||
              group.title.toLocaleLowerCase().includes(q),
          )
        : group.chats,
    }))
    .filter((group) => group.chats.length > 0);
});

const plainChats = computed(() => {
  const all = chatsByRole.value.get("") ?? [];
  const q = needle.value;
  return q ? all.filter((chat) => chat.title.toLocaleLowerCase().includes(q)) : all;
});

function isExpanded(key: string, defaultOpen = false): boolean {
  if (needle.value) return true;
  return expanded.value[key] ?? defaultOpen;
}

function toggleGroup(key: string, defaultOpen = false) {
  expanded.value = {
    ...expanded.value,
    [key]: !isExpanded(key, defaultOpen),
  };
}

function openRoleChat(roleId: string) {
  emit("command", "ide.agent.role.open", { role: roleId });
}

function editRole(roleId: string) {
  emit("command", "ide.agent.role.edit", { role: roleId });
}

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

function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "сейчас";
  if (min < 60) return `${min} мин`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} д`;
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

defineExpose({ refresh, refreshing: loading });
</script>

<template>
  <div class="roles-panel">
    <UiSidebarHeader title="Роли" :count="roles.length || undefined">
      <template #actions>
        <UiButton
          shape="icon"
          size="sm"
          title="Настройки ролей"
          aria-label="Настройки ролей"
          @click="openRoleSettings"
        >
          <ProjectorIcon name="settings" aria-hidden="true" />
        </UiButton>
      </template>
    </UiSidebarHeader>

    <UiSidebarSearch
      v-if="roles.length > 3 || recentChats.length > 5"
      v-model="query"
      placeholder="Поиск ролей и чатов…"
      aria-label="Поиск ролей и чатов"
    />

    <UiMessage v-if="error" tone="danger" size="xs" flush class="error-box" role="alert">
      {{ error }}
    </UiMessage>

    <div class="body">
      <UiLoader v-if="loading && !roles.length && !recentChats.length" size="sm" align="center">
        Загружаю роли…
      </UiLoader>

      <div
        v-else-if="!roles.length && !deletedRoleGroups.length && !plainChats.length"
        class="empty"
      >
        <p>
          Ролей пока нет. Создайте роль с именем, аватаром и промптом, чтобы вести отдельные списки
          чатов.
        </p>
        <UiButton appearance="solid" size="sm" @click="openRoleSettings"> Настроить роли </UiButton>
      </div>

      <template v-else>
        <section v-for="entry in roleEntries" :key="entry.role.id" class="role-group">
          <div class="role-row">
            <button
              type="button"
              class="role-toggle"
              :aria-expanded="isExpanded(entry.role.id, entry.totalChats > 0)"
              @click="toggleGroup(entry.role.id, entry.totalChats > 0)"
            >
              <ProjectorIcon
                :name="
                  isExpanded(entry.role.id, entry.totalChats > 0) ? 'chevron-down' : 'chevron-right'
                "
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
                :title="`Настроить роль «${entry.title}»`"
                :aria-label="`Настроить роль «${entry.title}»`"
                data-command="ide.agent.role.edit"
                @click="editRole(entry.role.id)"
              >
                <ProjectorIcon name="settings-2" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div v-if="isExpanded(entry.role.id, entry.totalChats > 0)" class="chat-list">
            <div v-for="chat in entry.chats" :key="chat.chat" class="chat-row">
              <UiTooltip class="chat-tooltip">
                <template #default="{ describedby }">
                  <button
                    type="button"
                    class="chat-open"
                    :aria-describedby="describedby"
                    @click="openRecent(chat)"
                  >
                    <ProjectorIcon name="message-square" class="chat-icon" aria-hidden="true" />
                    <span class="chat-title">{{ chat.title || "Без названия" }}</span>
                    <span class="chat-time">{{ shortTime(chat.updatedAt) }}</span>
                  </button>
                </template>
                <template #content>{{ chat.title || "Без названия" }}</template>
              </UiTooltip>
              <button
                type="button"
                class="chat-del"
                title="Удалить чат из истории"
                aria-label="Удалить чат из истории"
                @click="removeRecent(chat)"
              >
                <ProjectorIcon name="x" aria-hidden="true" />
              </button>
            </div>
            <button
              v-if="!entry.chats.length"
              type="button"
              class="start-link"
              :disabled="!entry.agent && !entry.role.routerId"
              @click="openRoleChat(entry.role.id)"
            >
              <ProjectorIcon name="message-square-plus" class="chat-icon" aria-hidden="true" />
              <span>Начать чат с этой ролью</span>
            </button>
          </div>
        </section>

        <section
          v-for="group in deletedRoleGroups"
          :key="`deleted:${group.roleId}`"
          class="role-group muted-group"
        >
          <div class="role-row">
            <button
              type="button"
              class="role-toggle"
              :aria-expanded="isExpanded(`deleted:${group.roleId}`, false)"
              @click="toggleGroup(`deleted:${group.roleId}`, false)"
            >
              <ProjectorIcon
                :name="
                  isExpanded(`deleted:${group.roleId}`, false) ? 'chevron-down' : 'chevron-right'
                "
                class="chev"
                aria-hidden="true"
              />
              <RoleAvatar :avatar="group.avatar" :name="group.title" :size="24" />
              <span class="role-copy">
                <span class="role-name-row">
                  <span class="role-name">{{ group.title }}</span>
                  <UiBadge tone="neutral">удалена</UiBadge>
                </span>
                <span class="role-meta">{{ group.chats.length }}</span>
              </span>
            </button>
          </div>
          <div v-if="isExpanded(`deleted:${group.roleId}`, false)" class="chat-list">
            <div v-for="chat in group.chats" :key="chat.chat" class="chat-row">
              <UiTooltip class="chat-tooltip">
                <template #default="{ describedby }">
                  <button
                    type="button"
                    class="chat-open"
                    :aria-describedby="describedby"
                    @click="openRecent(chat)"
                  >
                    <ProjectorIcon name="message-square" class="chat-icon" aria-hidden="true" />
                    <span class="chat-title">{{ chat.title || "Без названия" }}</span>
                    <span class="chat-time">{{ shortTime(chat.updatedAt) }}</span>
                  </button>
                </template>
                <template #content>{{ chat.title || "Без названия" }}</template>
              </UiTooltip>
              <button
                type="button"
                class="chat-del"
                title="Удалить чат из истории"
                aria-label="Удалить чат из истории"
                @click="removeRecent(chat)"
              >
                <ProjectorIcon name="x" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>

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
          <div v-if="isExpanded('plain', !roles.length)" class="chat-list">
            <div v-for="chat in plainChats" :key="chat.chat" class="chat-row">
              <UiTooltip class="chat-tooltip">
                <template #default="{ describedby }">
                  <button
                    type="button"
                    class="chat-open"
                    :aria-describedby="describedby"
                    @click="openRecent(chat)"
                  >
                    <ProjectorIcon name="message-square" class="chat-icon" aria-hidden="true" />
                    <span class="chat-title">{{ chat.title || "Без названия" }}</span>
                    <span class="chat-time">{{ shortTime(chat.updatedAt) }}</span>
                  </button>
                </template>
                <template #content>{{ chat.title || "Без названия" }}</template>
              </UiTooltip>
              <button
                type="button"
                class="chat-del"
                title="Удалить чат из истории"
                aria-label="Удалить чат из истории"
                @click="removeRecent(chat)"
              >
                <ProjectorIcon name="x" aria-hidden="true" />
              </button>
            </div>
          </div>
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
.muted-group {
  opacity: 0.85;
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
.chat-list {
  display: grid;
  min-width: 0;
  gap: 1px;
}
.chat-row {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 2px;
  border-radius: var(--r-sm);
}
.chat-row:hover {
  background: var(--bg-3);
}
.chat-tooltip {
  flex: 1;
  min-width: 0;
}
.chat-open {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.chat-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--faint);
}
.chat-title {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-2xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-time {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--faint);
}
.chat-del {
  position: absolute;
  right: 2px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: var(--r-sm);
  background: var(--bg-3);
  color: var(--faint);
  opacity: 0;
  cursor: pointer;
  padding: 0;
}
.chat-row:hover .chat-del,
.chat-row:focus-within .chat-del {
  opacity: 1;
}
.chat-row:hover .chat-time,
.chat-row:focus-within .chat-time {
  opacity: 0;
}
.chat-del:hover {
  color: var(--err, var(--text));
  background: var(--bg-2);
}
.chat-del svg {
  width: 11px;
  height: 11px;
}
.start-link {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  text-align: left;
  cursor: pointer;
}
.start-link:hover:not(:disabled) {
  color: var(--text);
  background: var(--bg-3);
}
</style>
