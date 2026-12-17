<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  roleDisplayName,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import { useProjects } from "../../project/index.ts";
import {
  createBot as createBotApi,
  deleteBot as deleteBotApi,
  forgetBotMemory,
  readBotMemory,
  updateBot as updateBotApi,
  writeBotMemory,
} from "../api/bots.ts";
import { agentBotsCatalog, applyBots, botHomeLocation, loadBots } from "../model/bots.ts";
import { registerBotSettingsCommands } from "../model/bot-settings-commands.ts";
import AgentBotItems from "./AgentBotItems.vue";
import AgentBotMemoryCard from "./AgentBotMemoryCard.vue";
import AgentBotRoutines from "./AgentBotRoutines.vue";
import AgentBotWaits from "./AgentBotWaits.vue";

const props = defineProps<{
  role: AgentRoleView;
  botId?: string;
  saveRole?: () => Promise<boolean>;
}>();

const route = useRoute();
const router = useRouter();
const { projects, load: loadProjects } = useProjects();
const allBots = agentBotsCatalog;
const roleBots = computed(() => allBots.value.filter((bot) => bot.role.roleId === props.role.id));
const selectedId = ref(props.botId ?? "");
const selected = computed(
  () => roleBots.value.find((bot) => bot.id === selectedId.value) ?? roleBots.value[0],
);
const addingInstance = ref(false);
/** Empty string means a universal (project-independent) bot. */
const createProjectId = ref("");
const scopeProjectId = ref("");
const memory = ref("");
const memoryDraft = ref("");
const busy = ref("");
const error = ref("");

const projectOf = (id?: string) =>
  id ? projects.value.find((project) => project.id === id) : undefined;
const scopeLabelOf = (bot: AgentBot) =>
  bot.projectId ? (projectOf(bot.projectId)?.name ?? bot.projectId) : "Все проекты";
const availableProjects = computed(() => {
  const used = new Set(roleBots.value.map((bot) => bot.projectId).filter(Boolean));
  return projects.value.filter((project) => !used.has(project.id));
});
const hasGlobalBot = computed(() => roleBots.value.some((bot) => !bot.projectId));
/** Scopes the selected bot can move to: those no other bot of this role holds. */
const scopeProjects = computed(() => {
  const used = new Set(
    roleBots.value.filter((bot) => bot.id !== selected.value?.id).map((bot) => bot.projectId),
  );
  return {
    global: !used.has(undefined),
    projects: projects.value.filter((project) => !used.has(project.id)),
  };
});

const commands = useCommandScope(`agent-role-bot-tab:${useId()}`, () => ({
  surface: "agentBots",
  busy: busy.value,
  bots: allBots.value.length,
}));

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

async function enableBot(targetProjectId?: string) {
  const target = (targetProjectId ?? createProjectId.value).trim();
  if (props.saveRole) {
    const saved = await props.saveRole();
    if (!saved) return undefined;
  }
  return perform("create", async () => {
    const data = await createBotApi({
      name: roleDisplayName(props.role),
      role: props.role.id,
      ...(target ? { projectId: target } : {}),
    });
    applyBots(data.bots);
    selectedId.value = data.bot.id;
    addingInstance.value = false;
    return data.bot;
  });
}

async function saveScope(bot: AgentBot) {
  const nextProject = scopeProjectId.value.trim();
  if ((bot.projectId ?? "") === nextProject) return;
  await perform(bot.id, async () => {
    const data = await updateBotApi(bot.id, { projectId: nextProject || null });
    applyBots(data.bots);
  }).catch(() => undefined);
}

async function setPaused(bot: AgentBot, paused: boolean) {
  return perform(bot.id, async () => {
    const data = await updateBotApi(bot.id, { paused });
    applyBots(data.bots);
    return data.bot;
  });
}

async function disableBot(bot: AgentBot) {
  const confirmed = await confirmDialog({
    title: `Выключить режим бота для «${bot.name}»?`,
    message:
      "Расписания, обязательства, ожидания и память бота будут удалены. Сама роль, история чатов и рабочий каталог бота сохранятся.",
    confirmLabel: "Выключить",
    tone: "danger",
  });
  if (!confirmed) return;
  await perform(bot.id, async () => {
    applyBots((await deleteBotApi(bot.id)).bots);
    selectedId.value = "";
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
  bots: allBots,
  selected,
  busy,
  list: () => perform("list", () => loadBots(true)),
  create: async (args) => {
    const target = typeof args.projectId === "string" ? args.projectId : createProjectId.value;
    const created = await enableBot(target);
    if (!created) throw new Error("Не удалось включить режим бота");
    return created;
  },
  rename: async (bot, name) =>
    perform(bot.id, async () => {
      const data = await updateBotApi(bot.id, { name: name ?? bot.name });
      applyBots(data.bots);
      return data.bot;
    }),
  remove: disableBot,
  openHome,
  setPaused,
  saveMemory,
  forget,
});

watch(
  () => props.botId,
  (id) => {
    if (id) selectedId.value = id;
  },
  { immediate: true },
);

watch(
  selected,
  (bot) => {
    scopeProjectId.value = bot?.projectId ?? "";
    memory.value = "";
    memoryDraft.value = "";
    if (bot) void loadMemory(bot).catch(() => undefined);
  },
  { immediate: true },
);

onMounted(() => {
  commands.scope.activate();
  void loadBots().catch(() => undefined);
  void loadProjects();
});
</script>

<template>
  <div class="role-bot-tab">
    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <div v-if="!selected" class="enable-box">
      <div class="enable-copy">
        <h5>Режим бота выключен</h5>
        <p>
          Включите режим бота для этой роли — у неё появится постоянный Home Chat, память,
          расписания, обязательства и ожидания. По умолчанию бот универсальный и может работать с
          любыми проектами, но при желании его можно ограничить одним проектом.
        </p>
      </div>
      <UiField v-slot="{ control }" label="область работы">
        <UiControl v-bind="control" as="select" v-model="createProjectId" :disabled="!!busy">
          <option value="">Все проекты (универсальный бот)</option>
          <option v-for="project in projects" :key="project.id" :value="project.id">
            Проект: {{ project.name }}
          </option>
        </UiControl>
      </UiField>
      <UiInline justify="normal">
        <UiButton
          appearance="solid"
          size="sm"
          :busy="busy === 'create'"
          :disabled="!!busy"
          data-command="ide.agent.bot.create"
          @click="enableBot()"
        >
          <ProjectorIcon name="bot" class="btn-icon" aria-hidden="true" />
          Включить режим бота
        </UiButton>
      </UiInline>
    </div>

    <template v-else>
      <div v-if="roleBots.length > 1 || addingInstance" class="project-switcher">
        <div class="project-pills" role="group" aria-label="Экземпляры бота">
          <UiButton
            v-for="bot in roleBots"
            :key="bot.id"
            size="sm"
            :appearance="selected.id === bot.id && !addingInstance ? 'solid' : 'outline'"
            @click="
              selectedId = bot.id;
              addingInstance = false;
            "
          >
            {{ scopeLabelOf(bot) }}
          </UiButton>
          <UiButton
            v-if="!hasGlobalBot || availableProjects.length"
            size="sm"
            :appearance="addingInstance ? 'solid' : 'quiet'"
            @click="addingInstance = !addingInstance"
          >
            + Ещё
          </UiButton>
        </div>
        <div v-if="addingInstance" class="add-project-row">
          <UiControl as="select" v-model="createProjectId" :disabled="!!busy">
            <option v-if="!hasGlobalBot" value="">Все проекты (универсальный)</option>
            <option v-for="project in availableProjects" :key="project.id" :value="project.id">
              Проект: {{ project.name }}
            </option>
          </UiControl>
          <UiButton
            appearance="solid"
            size="sm"
            :busy="busy === 'create'"
            :disabled="!!busy || (hasGlobalBot && !createProjectId)"
            @click="enableBot()"
          >
            Подключить
          </UiButton>
        </div>
      </div>

      <div class="bot-status-bar">
        <div class="bot-status-info">
          <span class="status-project">
            {{ selected.projectId ? "Проект:" : "Область:" }}
            <strong>{{ scopeLabelOf(selected) }}</strong>
          </span>
          <UiBadge tone="neutral">{{ selected.projectId ? "проектный" : "универсальный" }}</UiBadge>
          <UiBadge v-if="selected.paused" tone="warning">на паузе</UiBadge>
        </div>
        <UiInline justify="normal" :gap="2">
          <UiButton
            appearance="solid"
            size="sm"
            data-command="ide.agent.bot.open"
            @click="commands.run('ide.agent.bot.open', { bot: selected.id })"
          >
            Открыть Home Chat
          </UiButton>
          <UiButton
            size="sm"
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
            v-if="roleBots.length === 1 && (!hasGlobalBot || availableProjects.length)"
            size="sm"
            appearance="quiet"
            :disabled="!!busy"
            title="Добавить отдельный экземпляр бота для проекта"
            @click="addingInstance = true"
          >
            + Проект
          </UiButton>
          <UiButton size="sm" tone="danger" :disabled="!!busy" @click="disableBot(selected)">
            Выключить бота
          </UiButton>
        </UiInline>
      </div>

      <div class="scope-row">
        <UiField v-slot="{ control }" label="привязка к проекту">
          <UiControl v-bind="control" as="select" v-model="scopeProjectId" :disabled="!!busy">
            <option value="" :disabled="!scopeProjects.global">
              Все проекты (универсальный бот)
            </option>
            <option v-for="project in scopeProjects.projects" :key="project.id" :value="project.id">
              {{ project.name }}
            </option>
          </UiControl>
        </UiField>
        <UiButton
          v-if="(selected.projectId ?? '') !== scopeProjectId"
          size="sm"
          appearance="solid"
          :disabled="!!busy"
          @click="saveScope(selected)"
        >
          Применить область
        </UiButton>
      </div>
      <UiHint v-if="(selected.projectId ?? '') !== scopeProjectId">
        История Home Chat и обязательства перейдут в новую область, а сессия внешнего агента
        начнётся заново: у неё сменится рабочая папка.
      </UiHint>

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
  </div>
</template>

<style scoped>
.role-bot-tab {
  display: grid;
  gap: var(--sp-3);
}
.enable-box {
  display: grid;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.enable-copy {
  display: grid;
  gap: 4px;
}
.enable-copy h5 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.enable-copy p {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.bot-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.bot-status-info {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
  font-size: var(--fs-xs);
  color: var(--muted);
}
.status-project strong {
  color: var(--text);
  font-weight: 600;
}
.scope-row {
  display: flex;
  align-items: flex-end;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.project-switcher {
  display: grid;
  gap: var(--sp-2);
}
.project-pills {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  flex-wrap: wrap;
}
.add-project-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.btn-icon {
  width: 13px;
  height: 13px;
}
</style>
