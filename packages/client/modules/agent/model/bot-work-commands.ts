import { commandArgs } from "../../../common/utilities/commands.ts";
import {
  answerBotItem,
  cancelBotWait,
  commentBotItem,
  createBotItem,
  createBotWait,
  deleteBotItem,
  loadBots,
  readBotItems,
  readBotWaits,
  updateBot,
  updateBotItem,
} from "../../agent-bots/index.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";

/** Commands for bot obligations, one-shot waits/reminders and pausing automatic wakes. */
export function registerBotWorkCommands(register: RegisterCommand, _projectId: string): void {
  const findBot = async (value: unknown) => {
    const id = commandArgs(value).bot;
    if (typeof id !== "string" || !id) throw new Error("bot: id бота");
    const bot = (await loadBots(true)).find((item) => item.id === id);
    if (!bot) throw new Error(`Бот не найден: ${id}`);
    return bot;
  };
  const findItem = async (botId: string, value: unknown) => {
    const itemId = commandArgs(value).item;
    if (typeof itemId !== "string" || !itemId) throw new Error("item: id обязательства");
    const item = (await readBotItems(botId)).find((entry) => entry.id === itemId);
    if (!item) throw new Error(`Обязательство не найдено: ${itemId}`);
    return item;
  };
  const add = (
    id: string,
    title: string,
    description: string,
    argsSpec: Record<string, string>,
    run: (args: unknown) => Promise<unknown>,
  ) => register(id, title, run, () => true, undefined, { description, arguments: argsSpec });

  const createWait = async (args: unknown, forcedKind?: "reminder") => {
    const input = commandArgs(args);
    const bot = await findBot(args);
    if (typeof input.prompt !== "string" || !input.prompt.trim())
      throw new Error("prompt: промпт ожидания");
    return (await createBotWait(bot.id, forcedKind ? { ...input, kind: forcedKind } : input)).wait;
  };

  add(
    "ide.agent.bot.items.list",
    "Обязательства бота",
    "Возвращает обязательства бота со статусами, ссылками на задания/workflow/PR, вопросами и комментариями.",
    { bot: "ID бота из ide.agent.bots.list" },
    async (args) => {
      const bot = await findBot(args);
      return { bot: bot.id, items: await readBotItems(bot.id) };
    },
  );
  add(
    "ide.agent.bot.item.get",
    "Обязательство бота",
    "Возвращает одно обязательство бота с вопросом, ссылками и комментариями.",
    { bot: "ID бота", item: "ID обязательства" },
    async (args) => {
      const bot = await findBot(args);
      return { bot: bot.id, item: await findItem(bot.id, args) };
    },
  );
  add(
    "ide.agent.bot.item.create",
    "Создать обязательство бота",
    "Создаёт обязательство бота по просьбе пользователя: title, doneMeans, status, links, question и comment.",
    {
      bot: "ID бота",
      title: "Название обязательства",
      doneMeans: "Что значит готово",
      status: "planned/working/waiting/needs-user/done/canceled",
      links: "Массив ссылок на job/workflow/pr/canvas/routine",
      question: "Вопрос пользователю",
      comment: "Начальный комментарий",
    },
    async (args) => {
      const input = commandArgs(args);
      const bot = await findBot(args);
      if (typeof input.title !== "string" || !input.title.trim())
        throw new Error("title: название обязательства");
      return (await createBotItem(bot.id, input)).item;
    },
  );
  add(
    "ide.agent.bot.item.update",
    "Обновить обязательство бота",
    "Меняет название, критерий готовности, статус, ссылки или вопрос обязательства бота.",
    {
      bot: "ID бота",
      item: "ID обязательства",
      title: "Новое название",
      doneMeans: "Что значит готово",
      status: "Новый статус",
      links: "Новый массив ссылок",
      question: "Новый вопрос пользователю",
    },
    async (args) => {
      const bot = await findBot(args);
      const item = await findItem(bot.id, args);
      return (await updateBotItem(bot.id, item.id, commandArgs(args))).item;
    },
  );
  add(
    "ide.agent.bot.item.comment",
    "Комментарий обязательства бота",
    "Добавляет комментарий пользователя к обязательству бота, сохраняя его статус.",
    { bot: "ID бота", item: "ID обязательства", text: "Текст комментария" },
    async (args) => {
      const input = commandArgs(args);
      const bot = await findBot(args);
      const item = await findItem(bot.id, args);
      if (typeof input.text !== "string" || !input.text.trim())
        throw new Error("text: комментарий");
      return (await commentBotItem(bot.id, item.id, input.text)).item;
    },
  );
  add(
    "ide.agent.bot.item.answer",
    "Ответить на вопрос обязательства",
    "Отвечает на вопрос обязательства в статусе needs-user: текст или answers по id вопросов. Бот будится с ответом.",
    {
      bot: "ID бота",
      item: "ID обязательства",
      text: "Ответ своими словами",
      answers: "Объект { id вопроса: [id вариантов] }",
    },
    async (args) => {
      const input = commandArgs(args);
      const bot = await findBot(args);
      const item = await findItem(bot.id, args);
      const text =
        typeof input.text === "string"
          ? input.text
          : typeof input.answer === "string"
            ? input.answer
            : undefined;
      return (
        await answerBotItem(bot.id, item.id, {
          ...(text !== undefined ? { text } : {}),
          ...(input.answers !== undefined
            ? { answers: input.answers as Record<string, string[]> | null }
            : {}),
        })
      ).item;
    },
  );
  add(
    "ide.agent.bot.item.delete",
    "Удалить обязательство бота",
    "Удаляет запись обязательства бота по явной просьбе пользователя.",
    { bot: "ID бота", item: "ID обязательства" },
    async (args) => {
      const bot = await findBot(args);
      const item = await findItem(bot.id, args);
      await deleteBotItem(bot.id, item.id);
      return { bot: bot.id, item: item.id, deleted: true };
    },
  );
  add(
    "ide.agent.bot.waits.list",
    "Ожидания и напоминания бота",
    "Возвращает одноразовые ожидания и напоминания бота с временем, статусом, ошибкой и итогом.",
    { bot: "ID бота" },
    async (args) => {
      const bot = await findBot(args);
      return { bot: bot.id, waits: await readBotWaits(bot.id) };
    },
  );
  add(
    "ide.agent.bot.wait.create",
    "Создать ожидание бота",
    "Создаёт одноразовое пробуждение бота в Home Chat: kind wait или reminder, prompt и время fireAt/afterMs/minutes; requestId делает повтор идемпотентным.",
    {
      bot: "ID бота",
      prompt: "Промпт для Home Chat",
      kind: "wait или reminder",
      fireAt: "Момент времени (мс или ISO)",
      afterMs: "Через сколько миллисекунд",
      minutes: "Через сколько минут",
      itemId: "Связанное обязательство",
      requestId: "Ключ идемпотентности",
    },
    (args) => createWait(args),
  );
  add(
    "ide.agent.bot.reminder.create",
    "Создать напоминание бота",
    "Создаёт одноразовое напоминание, которое разбудит бота в Home Chat в указанный момент.",
    {
      bot: "ID бота",
      prompt: "Текст напоминания",
      fireAt: "Момент времени (мс или ISO)",
      afterMs: "Через сколько миллисекунд",
      minutes: "Через сколько минут",
      requestId: "Ключ идемпотентности",
    },
    (args) => createWait(args, "reminder"),
  );
  add(
    "ide.agent.bot.wait.cancel",
    "Отменить ожидание бота",
    "Отменяет ещё не выполненное одноразовое ожидание или напоминание бота.",
    { bot: "ID бота", wait: "ID ожидания из ide.agent.bot.waits.list" },
    async (args) => {
      const bot = await findBot(args);
      const waitId = commandArgs(args).wait;
      if (typeof waitId !== "string" || !waitId) throw new Error("wait: id ожидания");
      return (await cancelBotWait(bot.id, waitId)).wait;
    },
  );
  add(
    "ide.agent.bot.pause",
    "Приостановить автоматические пробуждения бота",
    "Запрещает новые автоматические пробуждения и очереди бота; уже идущий ход не отменяется. Проект и чат остаются доступны.",
    { bot: "ID бота" },
    async (args) => (await updateBot((await findBot(args)).id, { paused: true })).bot,
  );
  add(
    "ide.agent.bot.resume",
    "Возобновить автоматические пробуждения бота",
    "Снимает паузу с автоматических пробуждений и очереди бота.",
    { bot: "ID бота" },
    async (args) => (await updateBot((await findBot(args)).id, { paused: false })).bot,
  );
}
