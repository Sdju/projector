import type { Ref } from "vue";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import { commandArgs, type CommandScope } from "../../../common/utilities/commands.ts";
import type { UpdateBotInput } from "../api/bots.ts";

export interface BotSettingsCommandHandlers {
  bots: Ref<AgentBot[]>;
  selected: Ref<AgentBot | undefined>;
  busy: Ref<string>;
  list: () => Promise<AgentBot[]>;
  create: (args: Record<string, unknown>) => Promise<AgentBot>;
  rename: (bot: AgentBot, name?: string) => Promise<AgentBot>;
  update?: (bot: AgentBot, input: UpdateBotInput) => Promise<AgentBot>;
  remove: (bot: AgentBot) => Promise<void>;
  openHome: (bot: AgentBot) => Promise<void>;
  setPaused: (bot: AgentBot, paused: boolean) => Promise<AgentBot>;
  saveMemory: (bot: AgentBot, text?: string) => Promise<{ text: string }>;
  forget: (bot: AgentBot, fact: string) => Promise<{ text: string }>;
}

export function registerBotSettingsCommands(
  scope: CommandScope,
  handlers: BotSettingsCommandHandlers,
): void {
  const resolveBot = (args: Record<string, unknown>) =>
    handlers.bots.value.find((item) => item.id === args.bot) ?? handlers.selected.value;

  scope.registerCommand({
    id: "ide.agent.bots.list",
    title: "Список ботов",
    description: "Возвращает постоянных ботов, их проекты, роли и Home Chat.",
    run: () => handlers.list(),
  });
  scope.registerCommand({
    id: "ide.agent.bot.create",
    title: "Создать бота",
    description: "Создаёт постоянного бота из chat-роли или напрямую по id агента.",
    arguments: {
      name: "Название",
      role: "ID chat-роли (опционально)",
      agent: "ID агента (опционально)",
      projectId: "ID проекта",
    },
    enabled: () => !handlers.busy.value,
    run: (value) => handlers.create(commandArgs(value)),
  });
  scope.registerCommand({
    id: "ide.agent.bot.rename",
    title: "Переименовать бота",
    description: "Меняет название бота и отображаемое имя его новых ходов.",
    arguments: { bot: "ID бота", name: "Новое название" },
    enabled: () => !handlers.busy.value,
    run: async (value) => {
      const args = commandArgs(value);
      const bot = resolveBot(args);
      if (!bot) throw new Error("Выберите бота");
      return handlers.rename(bot, typeof args.name === "string" ? args.name : undefined);
    },
  });
  if (handlers.update) {
    const update = handlers.update;
    scope.registerCommand({
      id: "ide.agent.bot.update",
      title: "Обновить настройки бота",
      description: "Сохраняет профиль, промпт, агента/модель, навыки и MCP бота.",
      arguments: {
        bot: "ID бота",
        name: "Название",
        agent: "ID агента",
        role: "Конфигурация роли бота",
      },
      enabled: () => !handlers.busy.value,
      run: async (value) => {
        const args = commandArgs(value);
        const bot = resolveBot(args);
        if (!bot) throw new Error("Выберите бота");
        const input: UpdateBotInput = {
          ...(typeof args.name === "string" ? { name: args.name } : {}),
          ...(typeof args.agent === "string" ? { agent: args.agent } : {}),
          ...(typeof args.paused === "boolean" ? { paused: args.paused } : {}),
          ...(args.role && typeof args.role === "object" && !Array.isArray(args.role)
            ? { role: args.role as UpdateBotInput["role"] }
            : {}),
        };
        return update(bot, input);
      },
    });
  }
  scope.registerCommand({
    id: "ide.agent.bot.delete",
    title: "Удалить бота",
    description: "Удаляет запись бота и его память; сохранённые чаты не удаляются.",
    arguments: { bot: "ID бота" },
    enabled: () => !handlers.busy.value,
    run: async (value) => {
      const bot = resolveBot(commandArgs(value));
      if (bot) await handlers.remove(bot);
    },
  });
  scope.registerCommand({
    id: "ide.agent.bot.open",
    title: "Открыть Home Chat бота",
    description: "Переходит в основной проект бота и открывает его постоянный Home Chat.",
    arguments: { bot: "ID бота" },
    run: async (value) => {
      const bot = resolveBot(commandArgs(value));
      if (!bot) throw new Error("Выберите бота");
      return handlers.openHome(bot);
    },
  });
  scope.registerCommand({
    id: "ide.agent.bot.pause",
    title: "Приостановить бота",
    description: "Запрещает новые автоматические пробуждения и очереди бота.",
    arguments: { bot: "ID бота" },
    enabled: () => !handlers.busy.value,
    run: async (value) => {
      const bot = resolveBot(commandArgs(value));
      if (!bot) throw new Error("Выберите бота");
      return handlers.setPaused(bot, true);
    },
  });
  scope.registerCommand({
    id: "ide.agent.bot.resume",
    title: "Возобновить бота",
    description: "Снимает паузу с автоматических пробуждений и очереди бота.",
    arguments: { bot: "ID бота" },
    enabled: () => !handlers.busy.value,
    run: async (value) => {
      const bot = resolveBot(commandArgs(value));
      if (!bot) throw new Error("Выберите бота");
      return handlers.setPaused(bot, false);
    },
  });
  scope.registerCommand({
    id: "ide.agent.bot.memory.save",
    title: "Сохранить память бота",
    description: "Заменяет память выбранного бота; без text сохраняет редактор на экране.",
    arguments: { bot: "ID бота", text: "Новый текст памяти" },
    enabled: () => !handlers.busy.value,
    run: async (value) => {
      const args = commandArgs(value);
      const bot = resolveBot(args);
      if (!bot) throw new Error("Выберите бота");
      return handlers.saveMemory(bot, typeof args.text === "string" ? args.text : undefined);
    },
  });
  scope.registerCommand({
    id: "ide.agent.bot.memory.forget",
    title: "Забыть строку памяти бота",
    description: "Удаляет точно совпадающую строку из памяти бота.",
    arguments: { bot: "ID бота", fact: "Точная строка" },
    enabled: () => !handlers.busy.value,
    run: async (value) => {
      const args = commandArgs(value);
      const bot = resolveBot(args);
      if (!bot || typeof args.fact !== "string") throw new Error("Выберите бота и строку памяти");
      return handlers.forget(bot, args.fact);
    },
  });
}
