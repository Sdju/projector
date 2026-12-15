import { getCurrentInstance } from "vue";
import { commandArgs } from "../../../common/utilities/commands.ts";
import {
  botHomeTarget,
  forgetBotMemory,
  loadBots,
  readBotMemory,
  writeBotMemory,
} from "../../agent-bots/index.ts";
import { useIdeCommands } from "../../ide/index.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";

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
        projectId: bot.projectId,
        homeChatId: bot.homeChatId,
        role: bot.role,
        availableHere: bot.projectId === projectId,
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
    "ide.agent.bot.open",
    "Открыть Home Chat бота",
    async (args) => {
      const bot = await find(args);
      if (bot.projectId !== projectId) throw new Error("Бот принадлежит другому проекту");
      if (!api) throw new Error("Боты открываются только в рабочей области проекта");
      const target = await botHomeTarget(bot, projectId);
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
}
