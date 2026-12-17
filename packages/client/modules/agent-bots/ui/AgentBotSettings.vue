<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiSettingsSection from "../../../common/ui/UiSettingsSection.vue";
import { computed, onMounted, ref, useId, watch } from "vue";
import { useRouter } from "vue-router";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { RoleAvatar, loadAgentRoles, useAgentRoleSettings } from "../../agent-roles/index.ts";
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
import AgentBotRoutines from "./AgentBotRoutines.vue";
import AgentBotItems from "./AgentBotItems.vue";
import AgentBotWaits from "./AgentBotWaits.vue";

const props = defineProps<{ botId?: string; onOpen?: (id?: string) => void }>();
const router = useRouter();
const localId = ref("");
const activeId = computed(() => (props.onOpen ? (props.botId ?? "") : localId.value));
const bots = agentBotsCatalog;
const selected = computed(() => bots.value.find((bot) => bot.id === activeId.value));
const { chatRoles } = useAgentRoleSettings();
const { projects, load: loadProjects } = useProjects();
const creating = ref(false);
const name = ref("");
const role = ref("");
const projectId = ref("");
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
const projectOf = (id: string) => projects.value.find((project) => project.id === id);
const facts = computed(() => memory.value.split("\n").filter((line) => line.trim()));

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
  const botName = typeof args.name === "string" ? args.name : name.value;
  const roleId = typeof args.role === "string" ? args.role : role.value;
  const project = typeof args.projectId === "string" ? args.projectId : projectId.value;
  return perform("new", async () => {
    const data = await createBotApi({ name: botName, role: roleId, projectId: project });
    applyBots(data.bots);
    creating.value = false;
    name.value = "";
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

async function setPaused(bot: AgentBot, paused: boolean) {
  return perform(bot.id, async () => {
    const data = await updateBotApi(bot.id, { paused });
    applyBots(data.bots);
    return data.bot;
  });
}

async function remove(bot: AgentBot) {
  if (!window.confirm(`Удалить бота «${bot.name}»? Его чат останется в истории проекта.`)) return;
  await perform(bot.id, async () => {
    applyBots((await deleteBotApi(bot.id)).bots);
    open(undefined);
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

commands.scope.registerCommand({
  id: "ide.agent.bots.list",
  title: "Список ботов",
  description: "Возвращает постоянных ботов, их проекты, роли и Home Chat.",
  run: () => perform("list", () => loadBots(true)),
});
commands.scope.registerCommand({
  id: "ide.agent.bot.create",
  title: "Создать бота",
  description: "Создаёт постоянного бота из chat-роли и основного проекта.",
  arguments: { name: "Название", role: "ID chat-роли", projectId: "ID проекта" },
  enabled: () => !busy.value,
  run: (value) => create(commandArgs(value)),
});
commands.scope.registerCommand({
  id: "ide.agent.bot.rename",
  title: "Переименовать бота",
  description: "Меняет название бота и отображаемое имя его новых ходов.",
  arguments: { bot: "ID бота", name: "Новое название" },
  enabled: () => !busy.value,
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (!bot) throw new Error("Выберите бота");
    return rename(bot, typeof args.name === "string" ? args.name : undefined);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.delete",
  title: "Удалить бота",
  description: "Удаляет запись бота и его память; сохранённые чаты не удаляются.",
  arguments: { bot: "ID бота" },
  enabled: () => !busy.value,
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (bot) await remove(bot);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.open",
  title: "Открыть Home Chat бота",
  description: "Переходит в основной проект бота и открывает его постоянный Home Chat.",
  arguments: { bot: "ID бота" },
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (!bot) throw new Error("Выберите бота");
    return openHome(bot);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.pause",
  title: "Приостановить бота",
  description: "Запрещает новые автоматические пробуждения и очереди бота.",
  arguments: { bot: "ID бота" },
  enabled: () => !busy.value,
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (!bot) throw new Error("Выберите бота");
    return setPaused(bot, true);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.resume",
  title: "Возобновить бота",
  description: "Снимает паузу с автоматических пробуждений и очереди бота.",
  arguments: { bot: "ID бота" },
  enabled: () => !busy.value,
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (!bot) throw new Error("Выберите бота");
    return setPaused(bot, false);
  },
});
commands.scope.registerCommand({
  id: "ide.agent.bot.memory.save",
  title: "Сохранить память бота",
  description: "Заменяет память выбранного бота; без text сохраняет редактор на экране.",
  arguments: { bot: "ID бота", text: "Новый текст памяти" },
  enabled: () => !busy.value,
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (!bot) throw new Error("Выберите бота");
    return saveMemory(bot, typeof args.text === "string" ? args.text : undefined);
  },
});

commands.scope.registerCommand({
  id: "ide.agent.bot.memory.forget",
  title: "Забыть строку памяти бота",
  description: "Удаляет точно совпадающую строку из памяти бота.",
  arguments: { bot: "ID бота", fact: "Точная строка" },
  enabled: () => !busy.value,
  run: async (value) => {
    const args = commandArgs(value);
    const bot = bots.value.find((item) => item.id === args.bot) ?? selected.value;
    if (!bot || typeof args.fact !== "string") throw new Error("Выберите бота и строку памяти");
    return forget(bot, args.fact);
  },
});

watch(
  selected,
  (bot) => {
    draftName.value = bot?.name ?? "";
    memory.value = "";
    memoryDraft.value = "";
    if (bot) void loadMemory(bot).catch(() => undefined);
  },
  { immediate: true },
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
          <ProjectorIcon name="arrow-left" class="btn-icon" aria-hidden="true" /> Все боты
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
          <div>
            <h3>{{ selected.name }}</h3>
            <p>{{ projectOf(selected.projectId)?.name ?? selected.projectId }}</p>
          </div>
        </div>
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
      </UiCard>
      <AgentBotRoutines :bot="selected" />
      <AgentBotItems :bot="selected" />
      <AgentBotWaits :bot="selected" />
      <UiCard as="section" appearance="frame" class="bot-card">
        <h3>Память</h3>
        <UiHint>
          Короткие устойчивые заметки бота. Они передаются в каждый новый ход Home Chat; секреты
          здесь хранить нельзя.
        </UiHint>
        <UiField v-slot="{ control }" label="заметки бота">
          <UiControl
            v-bind="control"
            as="textarea"
            rows="7"
            v-model="memoryDraft"
            spellcheck="false"
            :disabled="busy === `memory:${selected.id}`"
            placeholder="Например: перед ревью сначала проверяй diff"
          />
        </UiField>
        <UiButton
          appearance="solid"
          :disabled="!!busy || memoryDraft === memory"
          data-command="ide.agent.bot.memory.save"
          @click="
            commands.run('ide.agent.bot.memory.save', { bot: selected.id, text: memoryDraft })
          "
        >
          Сохранить память
        </UiButton>
        <div v-if="facts.length" class="facts">
          <div v-for="fact in facts" :key="fact" class="fact">
            <span>{{ fact }}</span>
            <UiButton
              appearance="quiet"
              size="sm"
              :disabled="!!busy"
              :aria-label="`Забыть: ${fact}`"
              @click="commands.run('ide.agent.bot.memory.forget', { bot: selected.id, fact })"
            >
              Забыть
            </UiButton>
          </div>
        </div>
      </UiCard>
    </template>

    <template v-else>
      <UiInline>
        <p class="intro">Постоянные сотрудники на существующих ролях и моделях Projector.</p>
        <UiButton appearance="solid" @click="creating = !creating">Новый бот</UiButton>
      </UiInline>
      <UiCard v-if="creating" as="section" appearance="frame" class="bot-card">
        <UiField v-slot="{ control }" label="название">
          <UiControl v-bind="control" v-model="name" placeholder="Ревьюер" />
        </UiField>
        <UiField v-slot="{ control }" label="chat-роль">
          <UiControl v-bind="control" as="select" v-model="role">
            <option value="" disabled>Выберите роль</option>
            <option v-for="item in chatRoles" :key="item.id" :value="item.id">
              {{ item.displayName || item.name }}
            </option>
          </UiControl>
        </UiField>
        <UiField v-slot="{ control }" label="основной проект">
          <UiControl v-bind="control" as="select" v-model="projectId">
            <option value="" disabled>Выберите проект</option>
            <option v-for="project in projects" :key="project.id" :value="project.id">
              {{ project.name }}
            </option>
          </UiControl>
        </UiField>
        <UiButton
          appearance="solid"
          :disabled="!!busy || !name.trim() || !role || !projectId"
          data-command="ide.agent.bot.create"
          @click="commands.run('ide.agent.bot.create', { name, role, projectId })"
        >
          Создать бота
        </UiButton>
      </UiCard>
      <div v-if="bots.length" class="bot-list">
        <UiCard v-for="bot in bots" :key="bot.id" as="article" class="bot-row">
          <button class="bot-open" @click="open(bot.id)">
            <RoleAvatar :avatar="bot.role.avatar" :name="bot.name" fallback-icon="bot" :size="32" />
            <span>
              <strong>{{ bot.name }}</strong>
              <small>{{ projectOf(bot.projectId)?.name ?? bot.projectId }}</small>
            </span>
          </button>
          <UiButton size="sm" @click="commands.run('ide.agent.bot.open', { bot: bot.id })"
            >Чат</UiButton
          >
        </UiCard>
      </div>
      <UiHint v-else-if="!creating">
        Создайте chat-роль, затем бота на её основе. Роль фиксируется снимком: её последующие
        изменения не меняют бота.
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
.bot-heading h3,
.bot-card h3,
.intro {
  margin: 0;
}
.bot-heading p,
.intro {
  color: var(--text-2);
}
.bot-list,
.facts {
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
.fact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  border-top: 1px solid var(--line);
  padding-top: var(--sp-2);
}
</style>
