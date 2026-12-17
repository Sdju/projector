import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import { commandArgs } from "../../../common/utilities/commands.ts";
import {
  createBotRoutine,
  deleteBotRoutine,
  pauseBotRoutine,
  readBotActivity,
  readBotRoutines,
  resumeBotRoutine,
  runBotRoutine,
  updateBotRoutine,
} from "../../agent-bots/index.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";

export function registerBotRoutineCommands(
  register: RegisterCommand,
  find: (value: unknown) => Promise<AgentBot>,
): void {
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
