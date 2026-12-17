<script setup lang="ts">
import { computed, onMounted, ref, useId } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import UiBadge from "../../common/ui/UiBadge.vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiLoader from "../../common/ui/UiLoader.vue";
import { commandArgs, useCommandScope } from "../../common/utilities/commands.ts";
import {
  AgentBotSettings,
  AgentRoleBotTab,
  agentBotsCatalog,
  botHomeLocation,
  loadBots,
} from "../agent-bots/index.ts";
import {
  AgentRoleSettings,
  RoleAvatar,
  agentRolesCatalog,
  loadAgentRoles,
} from "../agent-roles/index.ts";
import { clientAgentByBackend } from "../agents-integration/catalog/index.ts";
import { useProjects } from "../project/index.ts";

const props = defineProps<{
  roleId?: string;
  botId?: string;
  onOpenRole?: (id?: string) => void;
  onOpenBot?: (id?: string) => void;
}>();

const route = useRoute();
const router = useRouter();
const { projects, load: loadProjects } = useProjects();
const bots = agentBotsCatalog;
const catalogsReady = ref(false);
const chatRoleIds = computed(
  () =>
    new Set(agentRolesCatalog.value.filter((role) => role.kind === "chat").map((role) => role.id)),
);

const projectOf = (id?: string) =>
  id ? projects.value.find((project) => project.id === id) : undefined;
const scopeLabelOf = (bot: AgentBot) =>
  bot.projectId ? (projectOf(bot.projectId)?.name ?? bot.projectId) : "Все проекты";
const agentOf = (backend: string) => clientAgentByBackend(backend);

function botsCountLabel(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${count} ботов`;
  if (mod10 === 1) return `${count} бот`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} бота`;
  return `${count} ботов`;
}

const botByRole = computed(() => {
  const map: Record<string, { paused?: boolean; projectName?: string; count: number }> = {};
  for (const bot of bots.value) {
    const roleId = bot.role.roleId;
    if (!chatRoleIds.value.has(roleId)) continue;
    const projectName = scopeLabelOf(bot);
    const prev = map[roleId];
    if (!prev) {
      map[roleId] = { paused: Boolean(bot.paused), projectName, count: 1 };
    } else {
      prev.count += 1;
      prev.paused = Boolean(prev.paused && bot.paused);
      prev.projectName = botsCountLabel(prev.count);
    }
  }
  return map;
});

const selectedBot = computed(() =>
  props.botId ? bots.value.find((bot) => bot.id === props.botId) : undefined,
);
const resolvedRoleId = computed(() => {
  if (props.roleId) return props.roleId;
  if (selectedBot.value && chatRoleIds.value.has(selectedBot.value.role.roleId)) {
    return selectedBot.value.role.roleId;
  }
  return undefined;
});
const initialRoleTab = computed(() =>
  !props.roleId && selectedBot.value && chatRoleIds.value.has(selectedBot.value.role.roleId)
    ? ("bot" as const)
    : undefined,
);
const resolvingBot = computed(() =>
  Boolean(props.botId && !resolvedRoleId.value && !catalogsReady.value),
);
const orphanBotId = computed(() =>
  props.botId && !resolvedRoleId.value && catalogsReady.value ? props.botId : undefined,
);
const orphanBots = computed(() =>
  bots.value.filter((bot) => !chatRoleIds.value.has(bot.role.roleId)),
);

const commands = useCommandScope(`agent-roles-bots-overview:${useId()}`, () => ({
  surface: "agentRoles",
  orphanBots: orphanBots.value.length,
}));
commands.scope.registerCommand({
  id: "ide.agent.bot.open",
  title: "Открыть Home Chat бота",
  description:
    "Открывает постоянный Home Chat бота: в его проекте, а у универсального бота — в открытом или первом проекте.",
  arguments: { bot: "ID бота" },
  run: async (value) => {
    const id = commandArgs(value).bot;
    const bot = typeof id === "string" ? bots.value.find((item) => item.id === id) : undefined;
    if (!bot) throw new Error("Бот не найден");
    await openBotHome(bot);
  },
});

function handleOpenRole(id?: string) {
  props.onOpenRole?.(id);
}

function refreshBots() {
  void loadBots(true).catch(() => undefined);
}

async function openBotHome(bot: AgentBot) {
  const location = botHomeLocation(
    bot,
    projects.value,
    route.name === "project" ? route : undefined,
  );
  if (location) await router.push(location);
}

onMounted(() => {
  void Promise.allSettled([loadAgentRoles(), loadBots()]).finally(() => {
    catalogsReady.value = true;
  });
  void loadProjects();
});
</script>

<template>
  <UiLoader v-if="resolvingBot" size="sm" align="center">Загружаю настройки бота…</UiLoader>

  <AgentBotSettings
    v-else-if="orphanBotId"
    :bot-id="orphanBotId"
    :on-open="onOpenBot"
    back-label="Все роли и боты"
  />

  <div v-else class="unified-roles">
    <AgentRoleSettings
      :role-id="resolvedRoleId"
      :on-open="handleOpenRole"
      :bot-tab="true"
      :bot-by-role="botByRole"
      :initial-tab="initialRoleTab"
      :on-role-saved="refreshBots"
      back-label="Все роли и боты"
    >
      <template #bot-tab="{ role, saveRole }">
        <AgentRoleBotTab :role="role" :bot-id="props.botId" :save-role="saveRole" />
      </template>
    </AgentRoleSettings>

    <section v-if="!resolvedRoleId && orphanBots.length" class="orphan-bots">
      <div class="orphan-head">
        <h3>Боты без роли</h3>
        <p class="summary">
          Боты, исходная роль которых была удалена или не задавалась. Их настройки редактируются в
          отдельной карточке.
        </p>
      </div>
      <div class="bot-grid">
        <div v-for="bot in orphanBots" :key="bot.id" class="bot-tile" :data-bot-list-id="bot.id">
          <button type="button" class="bot-tile-main" @click="onOpenBot?.(bot.id)">
            <RoleAvatar
              :avatar="bot.role.avatar"
              :name="bot.name"
              :fallback-icon="agentOf(bot.agent)?.icon ?? 'bot'"
              :size="34"
            />
            <span class="tile-copy">
              <span class="tile-title-row">
                <span class="tile-title">{{ bot.name }}</span>
                <UiBadge tone="neutral">бот</UiBadge>
                <UiBadge v-if="bot.paused" tone="warning">пауза</UiBadge>
              </span>
              <span class="tile-sub">
                {{ scopeLabelOf(bot) }} ·
                {{ agentOf(bot.agent)?.title ?? bot.agent }}
              </span>
            </span>
          </button>
          <UiButton
            size="sm"
            appearance="quiet"
            title="Открыть Home Chat бота"
            data-command="ide.agent.bot.open"
            @click="commands.run('ide.agent.bot.open', { bot: bot.id })"
          >
            Чат
          </UiButton>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.unified-roles {
  display: grid;
  gap: var(--sp-3);
}
.orphan-bots {
  display: grid;
  gap: var(--sp-2);
  padding-top: var(--sp-3);
  border-top: 1px solid var(--line);
}
.orphan-head h3 {
  margin: 0 0 2px;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
}
.summary {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.bot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--sp-2);
}
.bot-tile {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.bot-tile:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.bot-tile-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-1) 0;
  border: 0;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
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
</style>
