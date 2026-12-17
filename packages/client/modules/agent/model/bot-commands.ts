import { getCurrentInstance } from "vue";
import { commandArgs } from "../../../common/utilities/commands.ts";
import {
  applyBots,
  botHomeTarget,
  botSection,
  createBot,
  createBotRoutine,
  deleteBot,
  deleteBotRoutine,
  forgetBotMemory,
  loadBots,
  pauseBotRoutine,
  readBotActivity,
  readBotMemory,
  readBotRoutines,
  resumeBotRoutine,
  runBotRoutine,
  updateBot,
  updateBotRoutine,
  writeBotMemory,
} from "../../agent-bots/index.ts";
import { loadChatRoles } from "../../agent-roles/index.ts";
import { appSettingsSection } from "../../settings/index.ts";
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
      const targetProject =
        typeof input.projectId === "string" && input.projectId ? input.projectId : projectId;
      let data;
      if (roleId) {
        const roles = await loadChatRoles(targetProject);
        if (!roles.some((role) => role.id === roleId))
          throw new Error(`Chat-роль недоступна в проекте: ${roleId}`);
        data = await createBot({
          name: input.name,
          role: roleId,
          projectId: targetProject,
        });
      } else {
        data = await createBot({
          name: input.name,
          agent,
          projectId: targetProject,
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
        "Создаёт постоянного бота из chat-роли или напрямую по id агента (без предварительной роли) по явной просьбе пользователя. projectId необязателен: по умолчанию текущий проект. После создания откройте Home Chat командой ide.agent.bot.open.",
      arguments: {
        name: "Название бота",
        role: "ID chat-роли из ide.agent.roles.chat.list (опционально, если указан agent)",
        agent: "ID агента для создания бота без роли (например, projector, claude-code)",
        prompt: "Промпт бота (при создании без роли)",
        projectId: "ID основного проекта; по умолчанию текущий",
      },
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
  const routineOf = async (value: unknown) => {
    const args = commandArgs(value);
    const bot = await find(value);
    if (typeof args.routine !== "string" || !args.routine)
      throw new Error("routine: id расписания из ide.agent.bot.routines.list");
    return { args, bot, routineId: args.routine };
  };
  register(
    "ide.agent.bot.routines.list",
    "Расписания бота",
    async (args) => {
      const bot = await find(args);
      return { bot: bot.id, routines: await readBotRoutines(bot.id) };
    },
    () => true,
    undefined,
    {
      description:
        "Возвращает расписания бота: интервал, фиксированное время или одноразовый запуск, nextRunAt, последний статус и ошибку.",
      arguments: { bot: "ID бота" },
    },
  );
  register(
    "ide.agent.bot.routine.create",
    "Создать расписание бота",
    async (args) => {
      const input = commandArgs(args);
      const bot = await find(args);
      if (typeof input.name !== "string" || !input.name.trim())
        throw new Error("name: название расписания");
      if (typeof input.prompt !== "string" || !input.prompt.trim())
        throw new Error("prompt: промпт расписания");
      if (!input.schedule || typeof input.schedule !== "object")
        throw new Error(
          "schedule: {type:'interval',everyMs} | {type:'fixed_time',timeOfDay,weekdays?} | {type:'once',runAt}",
        );
      const data = await createBotRoutine(bot.id, {
        name: input.name,
        prompt: input.prompt,
        schedule: input.schedule as never,
      });
      return data.routine;
    },
    () => true,
    undefined,
    {
      description:
        "Создаёт расписание бота для проактивного запуска промпта в Home Chat. interval не чаще раза в минуту; once требует будущее время.",
      arguments: {
        bot: "ID бота",
        name: "Название расписания",
        prompt: "Промпт для Home Chat",
        schedule: "Объект расписания",
      },
    },
  );
  register(
    "ide.agent.bot.routine.update",
    "Изменить расписание бота",
    async (args) => {
      const { args: input, bot, routineId } = await routineOf(args);
      const data = await updateBotRoutine(bot.id, routineId, {
        ...(typeof input.name === "string" ? { name: input.name } : {}),
        ...(typeof input.prompt === "string" ? { prompt: input.prompt } : {}),
        ...(input.schedule !== undefined ? { schedule: input.schedule as never } : {}),
        ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
      });
      return data.routine;
    },
    () => true,
    undefined,
    {
      description: "Меняет название, промпт, расписание или включённость расписания бота.",
      arguments: {
        bot: "ID бота",
        routine: "ID расписания",
        name: "Новое название",
        prompt: "Новый промпт",
        schedule: "Новое расписание",
      },
    },
  );
  register(
    "ide.agent.bot.routine.delete",
    "Удалить расписание бота",
    async (args) => {
      const { bot, routineId } = await routineOf(args);
      await deleteBotRoutine(bot.id, routineId);
      return { bot: bot.id, routine: routineId, deleted: true };
    },
    () => true,
    undefined,
    {
      description: "Удаляет расписание бота и журнал его запусков по явной просьбе пользователя.",
      arguments: { bot: "ID бота", routine: "ID расписания" },
    },
  );
  register(
    "ide.agent.bot.routine.pause",
    "Приостановить расписание бота",
    async (args) => {
      const { bot, routineId } = await routineOf(args);
      return (await pauseBotRoutine(bot.id, routineId)).routine;
    },
    () => true,
    undefined,
    {
      description:
        "Приостанавливает автоматические запуски расписания и пропускает его ожидающий запуск. Уже идущий ход не отменяется.",
      arguments: { bot: "ID бота", routine: "ID расписания" },
    },
  );
  register(
    "ide.agent.bot.routine.resume",
    "Возобновить расписание бота",
    async (args) => {
      const { bot, routineId } = await routineOf(args);
      return (await resumeBotRoutine(bot.id, routineId)).routine;
    },
    () => true,
    undefined,
    {
      description: "Возобновляет расписание с ближайшего будущего слота и сбрасывает серию ошибок.",
      arguments: { bot: "ID бота", routine: "ID расписания" },
    },
  );
  register(
    "ide.agent.bot.routine.run",
    "Запустить расписание сейчас",
    async (args) => {
      const { args: input, bot, routineId } = await routineOf(args);
      return (
        await runBotRoutine(
          bot.id,
          routineId,
          typeof input.requestId === "string" ? input.requestId : undefined,
        )
      ).run;
    },
    () => true,
    undefined,
    {
      description:
        "Ставит явный запуск расписания в очередь бота и выполняет его сразу, если бот свободен. Второй ожидающий запуск не создаётся.",
      arguments: { bot: "ID бота", routine: "ID расписания", requestId: "Ключ идемпотентности" },
    },
  );
  register(
    "ide.agent.bot.activity.list",
    "Активность расписаний бота",
    async (args) => {
      const bot = await find(args);
      return { bot: bot.id, activity: await readBotActivity(bot.id) };
    },
    () => true,
    undefined,
    {
      description:
        "Возвращает последние запуски расписаний бота со статусами, ошибками и краткими результатами.",
      arguments: { bot: "ID бота" },
    },
  );
}
