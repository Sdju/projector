import { getCurrentInstance } from "vue";
import { botAllowsProject } from "@ai-projector/core/modules/agent-bot/index.ts";
import { commandArgs } from "../../../common/utilities/commands.ts";
import {
  applyBots,
  botHomeTarget,
  botSection,
  createBot,
  deleteBot,
  forgetBotMemory,
  loadBots,
  readBotMemory,
  updateBot,
  writeBotMemory,
} from "../../agent-bots/index.ts";
import { loadChatRoles } from "../../agent-roles/index.ts";
import { appSettingsSection } from "../../settings/index.ts";
import { useIdeCommands } from "../../ide/index.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";
import { registerBotRoutineCommands } from "./bot-routine-commands.ts";
import { registerBotGroupCommands } from "./bot-group-commands.ts";

interface BotCommands {
  executeCommand(id: string, args?: unknown, options?: { scope?: string }): Promise<unknown>;
}

export function registerBotCommands(
  register: RegisterCommand,
  projectId: string,
  api: BotCommands | undefined = getCurrentInstance() ? useIdeCommands().api : undefined,
): void {
  const find = async (value: unknown) => {
    const id = commandArgs(value).bot;
    if (typeof id !== "string" || !id) throw new Error("bot: id бота");
    const bot = (await loadBots(true)).find((item) => item.id === id);
    if (!bot) throw new Error(`Бот не найден: ${id}`);
    return bot;
  };

  register(
    "ide.agent.bots.list",
    "Постоянные боты",
    async () => ({
      bots: (await loadBots(true)).map((bot) => ({
        id: bot.id,
        name: bot.name,
        agent: bot.agent,
        projectId: bot.projectId ?? "",
        homeChatId: bot.homeChatId,
        role: bot.role,
        availableHere: botAllowsProject(bot, projectId),
      })),
    }),
    () => true,
    undefined,
    {
      description:
        "Возвращает постоянных ботов: id, название, агент, проект, Home Chat и снимок роли. availableHere показывает, что бота можно открыть в этом проекте.",
    },
  );
  register(
    "ide.agent.bot.create",
    "Создать постоянного бота",
    async (args) => {
      const input = commandArgs(args);
      if (typeof input.name !== "string" || !input.name.trim())
        throw new Error("name: название бота");
      const roleId = typeof input.role === "string" ? input.role.trim() : "";
      const agent = typeof input.agent === "string" ? input.agent.trim() : "";
      if (!roleId && !agent)
        throw new Error("role: id chat-роли из ide.agent.roles.chat.list или agent: id агента");
      const isGlobal = input.global === true || input.projectId === "";
      const targetProject = isGlobal
        ? undefined
        : typeof input.projectId === "string" && input.projectId
          ? input.projectId
          : projectId;
      let data;
      if (roleId) {
        const roles = await loadChatRoles(targetProject ?? "");
        if (!roles.some((role) => role.id === roleId))
          throw new Error(`Chat-роль недоступна: ${roleId}`);
        data = await createBot({
          name: input.name,
          role: roleId,
          ...(targetProject ? { projectId: targetProject } : {}),
        });
      } else {
        data = await createBot({
          name: input.name,
          agent,
          ...(targetProject ? { projectId: targetProject } : {}),
          ...(typeof input.prompt === "string" ? { prompt: input.prompt } : {}),
        });
      }
      applyBots(data.bots);
      return data.bot;
    },
    () => true,
    undefined,
    {
      description:
        "Создаёт постоянного бота из chat-роли или напрямую по id агента (без предварительной роли) по явной просьбе пользователя. Без projectId и global бот привязывается к текущему проекту; global: true создаёт универсального бота для всех проектов (из глобальной chat-роли). После создания откройте Home Chat командой ide.agent.bot.open.",
      arguments: {
        name: "Название бота",
        role: "ID chat-роли из ide.agent.roles.chat.list (опционально, если указан agent)",
        agent: "ID агента для создания бота без роли (например, projector, claude-code)",
        prompt: "Промпт бота (при создании без роли)",
        projectId: "ID основного проекта; по умолчанию текущий",
        global: "true — универсальный бот без проекта",
      },
    },
  );
  register(
    "ide.agent.bot.open",
    "Открыть Home Chat бота",
    async (args) => {
      const bot = await find(args);
      if (bot.projectId && bot.projectId !== projectId)
        throw new Error("Бот принадлежит другому проекту");
      if (!api) throw new Error("Боты открываются только в рабочей области проекта");
      const target = await botHomeTarget(bot, bot.projectId ?? "");
      const command = `ide.workbench.${target.tab}.open`;
      await api.executeCommand(command, target.params, { scope: `editor:${projectId}` });
      return { bot: bot.id, name: bot.name, chatId: bot.homeChatId, command };
    },
    () => true,
    undefined,
    {
      description:
        "Открывает или фокусирует постоянный Home Chat бота в его основном проекте. Список id даёт ide.agent.bots.list.",
      arguments: { bot: "ID бота из ide.agent.bots.list" },
    },
  );
  register(
    "ide.agent.bot.rename",
    "Переименовать бота",
    async (args) => {
      const bot = await find(args);
      const name = commandArgs(args).name;
      if (typeof name !== "string" || !name.trim()) throw new Error("name: новое название бота");
      const data = await updateBot(bot.id, { name });
      applyBots(data.bots);
      return data.bot;
    },
    () => true,
    undefined,
    {
      description: "Меняет название бота по явной просьбе пользователя, сохраняя его Home Chat.",
      arguments: { bot: "ID бота", name: "Новое название" },
    },
  );
  register(
    "ide.agent.bot.edit",
    "Открыть настройки бота",
    async (args) => {
      const bot = await find(args);
      if (!api) throw new Error("Настройки бота открываются только в рабочей области проекта");
      appSettingsSection.value = botSection(bot.id);
      await api.executeCommand("ide.workbench.settings.open", undefined, {
        scope: `editor:${projectId}`,
      });
      return { bot: bot.id, name: bot.name, section: botSection(bot.id) };
    },
    () => true,
    undefined,
    {
      description:
        "Открывает настройки бота в Настройки → Роли и боты (на вкладке «Бот» карточки роли или в карточке бота без роли).",
      arguments: { bot: "ID бота" },
    },
  );
  register(
    "ide.agent.bot.delete",
    "Удалить бота",
    async (args) => {
      const bot = await find(args);
      applyBots((await deleteBot(bot.id)).bots);
      return { bot: bot.id, deleted: true };
    },
    () => true,
    undefined,
    {
      description:
        "Удаляет бота и его память только по явной просьбе пользователя. Сохранённые чаты, задания и рабочие деревья не удаляются.",
      arguments: { bot: "ID бота" },
    },
  );
  register(
    "ide.agent.bot.memory.read",
    "Прочитать память бота",
    async (args) => {
      const bot = await find(args);
      return { bot: bot.id, ...(await readBotMemory(bot.id)) };
    },
    () => true,
    undefined,
    {
      description: "Возвращает постоянные заметки бота. Не содержит историю его чата.",
      arguments: { bot: "ID бота" },
    },
  );
  register(
    "ide.agent.bot.memory.write",
    "Записать память бота",
    async (args) => {
      const bot = await find(args);
      const text = commandArgs(args).text;
      if (typeof text !== "string") throw new Error("text: текст памяти");
      return { bot: bot.id, ...(await writeBotMemory(bot.id, text)) };
    },
    () => true,
    undefined,
    {
      description:
        "Заменяет память бота целиком по явной просьбе пользователя. Пустой text очищает её. Лимит 6000 знаков; секреты записывать нельзя.",
      arguments: { bot: "ID бота", text: "Новый текст памяти" },
    },
  );
  register(
    "ide.agent.bot.memory.forget",
    "Забыть строку памяти бота",
    async (args) => {
      const bot = await find(args);
      const fact = commandArgs(args).fact;
      if (typeof fact !== "string" || !fact.trim()) throw new Error("fact: точная строка памяти");
      return { bot: bot.id, ...(await forgetBotMemory(bot.id, fact)) };
    },
    () => true,
    undefined,
    {
      description: "Удаляет одну точно совпадающую строку из памяти бота по просьбе пользователя.",
      arguments: { bot: "ID бота", fact: "Точная строка без перевода строки" },
    },
  );
  registerBotRoutineCommands(register, find);
  registerBotGroupCommands(register, projectId, api);
}
