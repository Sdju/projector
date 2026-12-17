<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from "vue";
import { useRouter } from "vue-router";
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
import { projectRoute, useProjects } from "../../project/index.ts";
import {
  createBot as createBotApi,
  deleteBot as deleteBotApi,
  forgetBotMemory,
  readBotMemory,
  updateBot as updateBotApi,
  writeBotMemory,
} from "../api/bots.ts";
import { agentBotsCatalog, applyBots, loadBots } from "../model/bots.ts";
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

const router = useRouter();
const { projects, load: loadProjects } = useProjects();
const allBots = agentBotsCatalog;
const roleBots = computed(() => allBots.value.filter((bot) => bot.role.roleId === props.role.id));
const selectedId = ref(props.botId ?? "");
const selected = computed(
  () => roleBots.value.find((bot) => bot.id === selectedId.value) ?? roleBots.value[0],
);
const addingProject = ref(false);
const projectId = ref("");
const memory = ref("");
const memoryDraft = ref("");
const busy = ref("");
const error = ref("");

const projectOf = (id: string) => projects.value.find((project) => project.id === id);
const availableProjects = computed(() => {
  const used = new Set(roleBots.value.map((bot) => bot.projectId));
  return projects.value.filter((project) => !used.has(project.id));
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

async function enableBot(targetProjectId?: string, explicitName?: string) {
  const target = (targetProjectId ?? projectId.value).trim();
  if (!target) {
    error.value = "Выберите проект для бота";
    return undefined;
  }
  if (props.saveRole) {
    const saved = await props.saveRole();
    if (!saved) return undefined;
    await nextTick();
  }
  return perform("create", async () => {
    const data = await createBotApi({
      name: explicitName?.trim() || roleDisplayName(props.role),
      role: props.role.id,
      projectId: target,
    });
    applyBots(data.bots);
    selectedId.value = data.bot.id;
    addingProject.value = false;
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

async function disableBot(bot: AgentBot) {
  const confirmed = await confirmDialog({
    title: `Выключить режим бота для «${bot.name}»?`,
    message:
      "Расписания, обязательства, ожидания и память бота будут удалены. Сама роль и история чатов сохранятся.",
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
  const project = projectOf(bot.projectId);
  if (!project) throw new Error("Проект бота не найден");
  await router.push({ path: projectRoute(project.path), query: { bot: bot.id } });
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
    const target = typeof args.projectId === "string" ? args.projectId : projectId.value;
    const explicitRole = typeof args.role === "string" ? args.role.trim() : "";
    const explicitAgent = typeof args.agent === "string" ? args.agent.trim() : "";
    const explicitName = typeof args.name === "string" ? args.name.trim() : "";
    if ((explicitRole && explicitRole !== props.role.id) || (!explicitRole && explicitAgent)) {
      return perform("create", async () => {
        const payload = explicitRole
          ? {
              name: explicitName || roleDisplayName(props.role),
              role: explicitRole,
              projectId: target,
            }
          : {
              name: explicitName || roleDisplayName(props.role),
              agent: explicitAgent,
              projectId: target,
            };
        const data = await createBotApi(payload);
        applyBots(data.bots);
        return data.bot;
      });
    }
    const created = await enableBot(target, explicitName || undefined);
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
);

watch(
  availableProjects,
  (list) => {
    if (!list.some((item) => item.id === projectId.value)) {
      projectId.value = list[0]?.id ?? "";
    }
  },
  { immediate: true },
);

watch(
  selected,
  (bot) => {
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
          Включите режим бота для этой роли — у неё появится постоянный Home Chat в выбранном
          проекте, память, расписания, обязательства и ожидания. Правки профиля, промпта, модели и
          инструментов роли будут автоматически применяться к боту.
        </p>
      </div>
      <UiField v-if="projects.length" v-slot="{ control }" label="основной проект">
        <UiControl v-bind="control" as="select" v-model="projectId" :disabled="!!busy">
          <option v-for="project in projects" :key="project.id" :value="project.id">
            {{ project.name }}
          </option>
        </UiControl>
      </UiField>
      <UiHint v-else>Сначала добавьте хотя бы один проект в Projector.</UiHint>
      <UiInline justify="normal">
        <UiButton
          appearance="solid"
          size="sm"
          :busy="busy === 'create'"
          :disabled="!!busy || !projectId"
          data-command="ide.agent.bot.create"
          @click="commands.run('ide.agent.bot.create', { projectId })"
        >
          <ProjectorIcon name="bot" class="btn-icon" aria-hidden="true" />
          Включить режим бота
        </UiButton>
      </UiInline>
    </div>

    <template v-else>
      <div v-if="roleBots.length > 1 || addingProject" class="project-switcher">
        <div class="project-pills" role="group" aria-label="Проекты бота">
          <UiButton
            v-for="bot in roleBots"
            :key="bot.id"
            size="sm"
            :appearance="selected.id === bot.id && !addingProject ? 'solid' : 'outline'"
            @click="
              selectedId = bot.id;
              addingProject = false;
            "
          >
            {{ projectOf(bot.projectId)?.name ?? bot.projectId }}
          </UiButton>
          <UiButton
            v-if="availableProjects.length"
            size="sm"
            :appearance="addingProject ? 'solid' : 'quiet'"
            @click="addingProject = !addingProject"
          >
            + Ещё проект
          </UiButton>
        </div>
        <div v-if="addingProject" class="add-project-row">
          <UiControl as="select" v-model="projectId" :disabled="!!busy">
            <option v-for="project in availableProjects" :key="project.id" :value="project.id">
              {{ project.name }}
            </option>
          </UiControl>
          <UiButton
            appearance="solid"
            size="sm"
            :busy="busy === 'create'"
            :disabled="!!busy || !projectId"
            data-command="ide.agent.bot.create"
            @click="commands.run('ide.agent.bot.create', { projectId })"
          >
            Подключить
          </UiButton>
        </div>
      </div>

      <div class="bot-status-bar">
        <div class="bot-status-info">
          <span class="status-project">
            Проект: <strong>{{ projectOf(selected.projectId)?.name ?? selected.projectId }}</strong>
          </span>
          <UiBadge tone="neutral">бот активен</UiBadge>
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
            v-if="roleBots.length === 1 && availableProjects.length"
            size="sm"
            appearance="quiet"
            :disabled="!!busy"
            title="Подключить бота этой роли ещё в один проект"
            @click="addingProject = true"
          >
            + Проект
          </UiButton>
          <UiButton
            size="sm"
            tone="danger"
            :disabled="!!busy"
            data-command="ide.agent.bot.delete"
            @click="commands.run('ide.agent.bot.delete', { bot: selected.id })"
          >
            Выключить бота
          </UiButton>
        </UiInline>
      </div>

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
