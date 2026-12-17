<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiSettingsSection from "../../../common/ui/UiSettingsSection.vue";
import { computed, onMounted, ref, useId, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import { RoleAvatar, loadAgentRoles, useAgentRoleSettings } from "../../agent-roles/index.ts";
import { useProjects } from "../../project/index.ts";
import {
  createBot as createBotApi,
  deleteBot as deleteBotApi,
  forgetBotMemory,
  readBotMemory,
  updateBot as updateBotApi,
  writeBotMemory,
  type CreateBotInput,
  type UpdateBotInput,
} from "../api/bots.ts";
import { agentBotsCatalog, applyBots, botHomeLocation, loadBots } from "../model/bots.ts";
import { registerBotSettingsCommands } from "../model/bot-settings-commands.ts";
import AgentBotCreateForm from "./AgentBotCreateForm.vue";
import AgentBotItems from "./AgentBotItems.vue";
import AgentBotMemoryCard from "./AgentBotMemoryCard.vue";
import AgentBotRoleConfig, { type BotConfigTab } from "./AgentBotRoleConfig.vue";
import AgentBotRoutines from "./AgentBotRoutines.vue";
import AgentBotWaits from "./AgentBotWaits.vue";

type BotEditorTab = "bot" | BotConfigTab;

const props = defineProps<{
  botId?: string;
  onOpen?: (id?: string) => void;
  backLabel?: string;
  initialRoleId?: string;
  initialCreating?: boolean;
}>();
const route = useRoute();
const router = useRouter();
const localId = ref("");
const activeId = computed(() => (props.onOpen ? (props.botId ?? "") : localId.value));
const bots = agentBotsCatalog;
const selected = computed(() => bots.value.find((bot) => bot.id === activeId.value));
const { chatRoles, agents } = useAgentRoleSettings();
const { projects, load: loadProjects } = useProjects();
const creating = ref(Boolean(props.initialCreating || props.initialRoleId));
const activeTab = ref<BotEditorTab>("bot");
const draftName = ref("");
const memory = ref("");
const memoryDraft = ref("");
const busy = ref("");
const error = ref("");
const commands = useCommandScope(`agent-bots-settings:${useId()}`, () => ({
  surface: "agentBots",
  busy: busy.value,
  bots: bots.value.length,
}));
const activate = () => commands.scope.activate();
const projectOf = (id?: string) =>
  id ? projects.value.find((project) => project.id === id) : undefined;
const scopeLabelOf = (bot: AgentBot) =>
  bot.projectId ? (projectOf(bot.projectId)?.name ?? bot.projectId) : "Все проекты";

function open(id?: string) {
  if (props.onOpen) props.onOpen(id);
  else localId.value = id ?? "";
}

async function perform<T>(key: string, action: () => Promise<T>): Promise<T> {
  busy.value = key;
  error.value = "";
  try {
    return await action();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось выполнить действие";
    throw cause;
  } finally {
    busy.value = "";
  }
}

async function create(args: Record<string, unknown> = {}) {
  const botName = typeof args.name === "string" ? args.name : "";
  const project = typeof args.projectId === "string" ? args.projectId : "";
  const payload: CreateBotInput =
    typeof args.role === "string" && args.role
      ? { name: botName, role: args.role, ...(project ? { projectId: project } : {}) }
      : {
          name: botName,
          agent: typeof args.agent === "string" ? args.agent : "projector",
          ...(project ? { projectId: project } : {}),
        };
  return perform("new", async () => {
    const data = await createBotApi(payload);
    applyBots(data.bots);
    creating.value = false;
    open(data.bot.id);
    return data.bot;
  });
}

async function rename(bot: AgentBot, value?: string) {
  return perform(bot.id, async () => {
    const data = await updateBotApi(bot.id, { name: value ?? draftName.value });
    applyBots(data.bots);
    return data.bot;
  });
}

async function saveConfig(bot: AgentBot, input: UpdateBotInput) {
  return perform(bot.id, async () => {
    const data = await updateBotApi(bot.id, input);
    applyBots(data.bots);
    return data.bot;
  });
}

async function setPaused(bot: AgentBot, paused: boolean) {
  return perform(bot.id, async () => {
    const data = await updateBotApi(bot.id, { paused });
    applyBots(data.bots);
    return data.bot;
  });
}

async function remove(bot: AgentBot) {
  const confirmed = await confirmDialog({
    title: `Удалить бота «${bot.name}»?`,
    message:
      "Расписания, обязательства, ожидания и память бота будут удалены. Сохранённые чаты и рабочий каталог бота останутся.",
    confirmLabel: "Удалить",
    tone: "danger",
  });
  if (!confirmed) return;
  await perform(bot.id, async () => {
    applyBots((await deleteBotApi(bot.id)).bots);
    open(undefined);
  }).catch(() => undefined);
}

async function openHome(bot: AgentBot) {
  const location = botHomeLocation(
    bot,
    projects.value,
    route.name === "project" ? route : undefined,
  );
  if (!location)
    throw new Error(
      bot.projectId ? "Проект бота не найден" : "Сначала добавьте проект в Projector",
    );
  await router.push(location);
}

async function loadMemory(bot: AgentBot) {
  const data = await perform(`memory:${bot.id}`, () => readBotMemory(bot.id));
  memory.value = data.text;
  memoryDraft.value = data.text;
}

async function saveMemory(bot: AgentBot, text?: string) {
  return perform(`memory:${bot.id}`, async () => {
    const data = await writeBotMemory(bot.id, text ?? memoryDraft.value);
    memory.value = data.text;
    memoryDraft.value = data.text;
    return data;
  });
}

async function forget(bot: AgentBot, fact: string) {
  return perform(`memory:${bot.id}`, async () => {
    const data = await forgetBotMemory(bot.id, fact);
    memory.value = data.text;
    memoryDraft.value = data.text;
    return data;
  });
}

registerBotSettingsCommands(commands.scope, {
  bots,
  selected,
  busy,
  list: () => perform("list", () => loadBots(true)),
  create,
  rename,
  update: saveConfig,
  remove,
  openHome,
  setPaused,
  saveMemory,
  forget,
});

watch(
  selected,
  (bot) => {
    activeTab.value = "bot";
    draftName.value = bot?.name ?? "";
    memory.value = "";
    memoryDraft.value = "";
    if (bot) void loadMemory(bot).catch(() => undefined);
  },
  { immediate: true },
);

watch(
  () => props.initialRoleId,
  (roleId) => {
    if (roleId) creating.value = true;
  },
);

onMounted(() => {
  void loadBots().catch(() => undefined);
  void loadAgentRoles().catch(() => undefined);
  void loadProjects();
});
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <template v-if="selected">
      <UiInline justify="normal">
        <UiButton appearance="quiet" size="sm" @click="open(undefined)">
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" />
          {{ backLabel || "Все боты" }}
        </UiButton>
      </UiInline>
      <UiCard as="section" appearance="frame" class="bot-card">
        <div class="bot-heading">
          <RoleAvatar
            :avatar="selected.role.avatar"
            :name="selected.name"
            fallback-icon="bot"
            :size="36"
          />
          <div class="bot-heading-copy">
            <div class="bot-title-row">
              <h3>{{ selected.name }}</h3>
              <UiBadge tone="neutral">бот</UiBadge>
              <UiBadge v-if="selected.paused" tone="warning">на паузе</UiBadge>
            </div>
            <p>{{ scopeLabelOf(selected) }}</p>
          </div>
        </div>
        <UiInline justify="normal">
          <UiButton
            data-command="ide.agent.bot.open"
            @click="commands.run('ide.agent.bot.open', { bot: selected.id })"
          >
            Открыть Home Chat
          </UiButton>
          <UiButton
            :disabled="!!busy"
            :data-command="selected.paused ? 'ide.agent.bot.resume' : 'ide.agent.bot.pause'"
            @click="
              commands.run(selected.paused ? 'ide.agent.bot.resume' : 'ide.agent.bot.pause', {
                bot: selected.id,
              })
            "
          >
            {{ selected.paused ? "Возобновить" : "Пауза" }}
          </UiButton>
          <UiButton
            tone="danger"
            :disabled="!!busy"
            @click="commands.run('ide.agent.bot.delete', { bot: selected.id })"
          >
            Удалить бота
          </UiButton>
        </UiInline>

        <nav class="bot-tabs" role="tablist" aria-label="Разделы настроек бота">
          <button
            v-for="tab in [
              { id: 'bot', label: 'Бот и память' },
              { id: 'profile', label: 'Профиль' },
              { id: 'prompt', label: 'Промпт' },
              { id: 'agent', label: 'Агент и модель' },
              { id: 'resources', label: 'Навыки и MCP' },
            ] as const"
            :key="tab.id"
            type="button"
            role="tab"
            class="bot-tab"
            :aria-selected="activeTab === tab.id"
            :class="{ active: activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </nav>

        <template v-if="activeTab === 'bot'">
          <UiField v-slot="{ control }" label="название">
            <UiControl v-bind="control" v-model="draftName" :disabled="busy === selected.id" />
          </UiField>
          <UiInline justify="normal">
            <UiButton
              appearance="solid"
              :disabled="!!busy || !draftName.trim() || draftName.trim() === selected.name"
              @click="commands.run('ide.agent.bot.rename', { bot: selected.id, name: draftName })"
            >
              Сохранить название
            </UiButton>
          </UiInline>
        </template>
      </UiCard>

      <template v-if="activeTab === 'bot'">
        <AgentBotRoutines :bot="selected" />
        <AgentBotItems :bot="selected" />
        <AgentBotWaits :bot="selected" />
        <AgentBotMemoryCard
          :memory="memory"
          :draft="memoryDraft"
          :busy="!!busy"
          :saving="busy === `memory:${selected.id}`"
          @update:draft="memoryDraft = $event"
          @save="commands.run('ide.agent.bot.memory.save', { bot: selected.id, text: memoryDraft })"
          @forget="
            (fact) =>
              selected && commands.run('ide.agent.bot.memory.forget', { bot: selected.id, fact })
          "
        />
      </template>

      <AgentBotRoleConfig
        v-else
        :key="selected.id"
        :bot="selected"
        :tab="activeTab"
        :busy="busy === selected.id"
        @save="
          (value) =>
            selected && commands.run('ide.agent.bot.update', { bot: selected.id, ...value })
        "
      />
    </template>

    <template v-else>
      <UiInline>
        <p class="intro">
          Постоянные сотрудники с Home Chat, памятью, расписаниями и обязательствами.
        </p>
        <UiButton appearance="solid" @click="creating = !creating">Новый бот</UiButton>
      </UiInline>
      <AgentBotCreateForm
        v-if="creating"
        :chat-roles="chatRoles"
        :agents="agents"
        :projects="projects"
        :busy="!!busy"
        :initial-role-id="initialRoleId"
        @create="(payload) => commands.run('ide.agent.bot.create', payload)"
      />
      <div v-if="bots.length" class="bot-list">
        <UiCard v-for="bot in bots" :key="bot.id" as="article" class="bot-row">
          <button class="bot-open" @click="open(bot.id)">
            <RoleAvatar :avatar="bot.role.avatar" :name="bot.name" fallback-icon="bot" :size="32" />
            <span>
              <strong>{{ bot.name }}</strong>
              <small>{{ scopeLabelOf(bot) }}</small>
            </span>
          </button>
          <UiButton size="sm" @click="commands.run('ide.agent.bot.open', { bot: bot.id })"
            >Чат</UiButton
          >
        </UiCard>
      </div>
      <UiHint v-else-if="!creating">
        Создайте бота с нуля или на основе существующей chat-роли. После создания его профиль,
        промпт, модель и инструменты можно редактировать прямо в карточке бота.
      </UiHint>
    </template>
  </UiSettingsSection>
</template>

<style scoped>
.bot-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.bot-heading,
.bot-row,
.bot-open {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
}
.bot-heading-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.bot-title-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.bot-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  border-bottom: 1px solid var(--line);
  margin: 0 calc(var(--sp-4) * -1);
  padding: 0 var(--sp-4);
  overflow-x: auto;
  scrollbar-width: none;
}
.bot-tabs::-webkit-scrollbar {
  display: none;
}
.bot-tab {
  display: inline-flex;
  align-items: center;
  padding: var(--sp-2) var(--sp-3);
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.bot-tab:hover {
  color: var(--text);
}
.bot-tab.active {
  color: var(--text);
  border-bottom-color: var(--accent);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
.bot-heading h3,
.intro {
  margin: 0;
}
.bot-heading p,
.intro {
  color: var(--text-2);
}
.bot-list {
  display: grid;
  gap: var(--sp-2);
}
.bot-row {
  justify-content: space-between;
  padding: var(--sp-3);
}
.bot-open {
  min-width: 0;
  flex: 1;
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.bot-open span {
  display: grid;
  min-width: 0;
}
.bot-open small {
  overflow: hidden;
  color: var(--text-2);
  text-overflow: ellipsis;
}
</style>
