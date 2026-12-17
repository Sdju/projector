import { botAllowsProject } from "@ai-projector/core/modules/agent-bot/index.ts";
import { listBots, readBot } from "../agent-bots/index.ts";
import { loadProjects } from "../projects/index.ts";
import {
  answerBotItemService,
  cancelBotWaitService,
  commentBotItemService,
  createBotItemService,
  createBotWaitService,
  deleteBotItemService,
  listBotItemsService,
  listBotWaitsService,
  readBotItemService,
  updateBotItemService,
} from "./bot-work.ts";
import { jobCommandSpecs } from "./command-jobs.ts";
import { str, type BotCommandSpec } from "./command-types.ts";

function botIdOf(args: Record<string, unknown>, context: { botId: string }): string {
  const botId = str(args.bot) || context.botId;
  if (botId !== context.botId) throw new Error("Бот принадлежит другому проекту");
  return botId;
}

const cmd = (
  id: string,
  title: string,
  description: string,
  run: BotCommandSpec["run"],
  args?: Record<string, string>,
): BotCommandSpec => ({ id, title, description, ...(args ? { arguments: args } : {}), run });

export const COMMANDS: BotCommandSpec[] = [
  cmd(
    "ide.projects.list",
    "Доступные проекты",
    "Возвращает проекты Projector, с которыми этот бот может работать (id, name, path).",
    async (_args, context) => {
      const bot = await readBot(context.botId);
      if (!bot) throw new Error("Бот не найден");
      const projects = (await loadProjects())
        .filter((project) => botAllowsProject(bot, project.id))
        .map(({ id, name, path }) => ({ id, name, path }));
      return { projects };
    },
  ),
  cmd(
    "ide.agent.bots.list",
    "Доступные боты",
    "Возвращает постоянных ботов: id, имя, проект и Home Chat.",
    async (_args, context) => {
      const current = await readBot(context.botId);
      return {
        bots: (await listBots())
          .filter((bot) =>
            context.projectId
              ? botAllowsProject(bot, context.projectId)
              : current
                ? bot.id === current.id ||
                  !bot.projectId ||
                  botAllowsProject(current, bot.projectId)
                : true,
          )
          .map(({ id, name, agent, projectId, homeChatId }) => ({
            id,
            name,
            agent,
            projectId: projectId ?? "",
            homeChatId,
          })),
      };
    },
  ),
  cmd(
    "ide.agent.bot.items.list",
    "Обязательства бота",
    "Возвращает обязательства бота со статусами, ссылками, вопросами и комментариями.",
    async (args, ctx) => {
      const bot = botIdOf(args, ctx);
      return { bot, items: await listBotItemsService(bot) };
    },
    { bot: "ID бота; по умолчанию этот бот" },
  ),
  cmd(
    "ide.agent.bot.item.get",
    "Обязательство бота",
    "Возвращает одно обязательство бота с вопросом, ссылками и комментариями.",
    async (args, ctx) => {
      const bot = botIdOf(args, ctx);
      return { bot, item: await readBotItemService(bot, str(args.item)) };
    },
    { item: "ID обязательства", bot: "ID бота" },
  ),
  cmd(
    "ide.agent.bot.item.create",
    "Создать обязательство",
    "Создаёт обязательство бота: title, doneMeans, status, links на job/workflow/pr/canvas/routine, question и comment.",
    async (args, ctx) => ({ item: await createBotItemService(botIdOf(args, ctx), args) }),
    {
      title: "Название обязательства",
      doneMeans: "Что значит готово",
      status: "planned, working, waiting, needs-user, done или canceled",
      links: "Массив ссылок вида {kind,id|url,label?}",
      question: "Вопрос пользователю для needs-user",
      comment: "Начальный комментарий",
    },
  ),
  cmd(
    "ide.agent.bot.item.update",
    "Обновить обязательство",
    "Меняет title, doneMeans, status, links, question или questions обязательства; revision растёт.",
    async (args, ctx) => ({
      item: await updateBotItemService(botIdOf(args, ctx), str(args.item), args),
    }),
    {
      item: "ID обязательства",
      title: "Новое название",
      doneMeans: "Что значит готово",
      status: "Новый статус",
      links: "Новый массив ссылок",
      question: "Новый вопрос пользователю",
    },
  ),
  cmd(
    "ide.agent.bot.item.comment",
    "Комментарий обязательства",
    "Добавляет комментарий бота к обязательству, не меняя статус и вопрос.",
    async (args, ctx) => ({
      item: await commentBotItemService(botIdOf(args, ctx), str(args.item), args.text, "bot"),
    }),
    { item: "ID обязательства", text: "Текст комментария" },
  ),
  cmd(
    "ide.agent.bot.item.answer",
    "Ответить на вопрос обязательства",
    "Записывает ответ пользователя на вопрос needs-user, переводит обязательство в работу и будит бота.",
    async (args, ctx) => ({
      item: await answerBotItemService(botIdOf(args, ctx), str(args.item), args),
    }),
    { item: "ID обязательства", text: "Ответ", answers: "Ответы по id вопросов" },
  ),
  cmd(
    "ide.agent.bot.item.delete",
    "Удалить обязательство",
    "Удаляет запись обязательства бота по явной просьбе; история чата остаётся.",
    async (args, ctx) => {
      await deleteBotItemService(botIdOf(args, ctx), str(args.item));
      return { item: str(args.item), deleted: true };
    },
    { item: "ID обязательства" },
  ),
  cmd(
    "ide.agent.bot.waits.list",
    "Ожидания и напоминания бота",
    "Возвращает одноразовые waits/reminders бота с датой, статусом и результатом.",
    async (args, ctx) => {
      const bot = botIdOf(args, ctx);
      return { bot, waits: await listBotWaitsService(bot) };
    },
    { bot: "ID бота" },
  ),
  cmd(
    "ide.agent.bot.wait.create",
    "Создать ожидание или напоминание",
    "Создаёт одноразовое пробуждение бота в Home Chat: prompt, fireAt/afterMs/minutes, kind wait или reminder, itemId, requestId.",
    async (args, ctx) => ({ wait: await createBotWaitService(botIdOf(args, ctx), args) }),
    {
      prompt: "Промпт для Home Chat",
      kind: "wait или reminder",
      afterMs: "Через сколько миллисекунд",
      fireAt: "Момент времени (мс или ISO)",
      itemId: "Связанное обязательство",
      requestId: "Ключ идемпотентности",
    },
  ),
  cmd(
    "ide.agent.bot.reminder.create",
    "Создать напоминание",
    "Создаёт одноразовое напоминание (kind reminder), которое разбудит бота в Home Chat в указанный момент.",
    async (args, ctx) => ({
      wait: await createBotWaitService(botIdOf(args, ctx), { ...args, kind: "reminder" }),
    }),
    {
      prompt: "Что напомнить",
      afterMs: "Через сколько миллисекунд",
      fireAt: "Момент времени (мс или ISO)",
      itemId: "Связанное обязательство",
    },
  ),
  cmd(
    "ide.agent.bot.wait.cancel",
    "Отменить ожидание",
    "Отменяет ещё не выполненное ожидание или напоминание бота.",
    async (args, ctx) => ({
      wait: await cancelBotWaitService(botIdOf(args, ctx), str(args.wait)),
    }),
    { wait: "ID ожидания" },
  ),
  ...jobCommandSpecs,
];
