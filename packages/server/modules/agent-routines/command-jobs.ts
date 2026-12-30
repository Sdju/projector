import { answerPreview } from "@ai-projector/core/modules/agent-answer/index.ts";
import { botAllowsProject } from "@ai-projector/core/modules/agent-bot/index.ts";
import { jobSelectionArgs } from "@ai-projector/core/modules/agent-job/index.ts";
import {
  isAgentAvailable,
  isHostedAgent,
  jobDiff,
  launchProjectJob,
  listAgentBackends,
  listJobs,
  readJob,
  waitForJob,
  type AgentJob,
} from "../agent/index.ts";
import { readAgentRole } from "../agent-roles/index.ts";
import { resolveOptionalRoute } from "../agent-routers/index.ts";
import { readBot } from "../agent-bots/index.ts";
import { loadProjects } from "../projects/index.ts";
import { updateBotItemService } from "./bot-work.ts";
import { str, type BotCommandSpec } from "./command-types.ts";
import { readBotItem } from "./items.ts";
import { NotFoundError } from "../http/index.ts";

async function startBotJob(
  context: { botId: string; projectId: string },
  args: Record<string, unknown>,
): Promise<AgentJob> {
  const bot = await readBot(context.botId);
  if (!bot || (bot.projectId ?? "") !== context.projectId) throw new Error("Бот не найден");
  const requested = str(args.projectId);
  if (bot.projectId && requested && requested !== bot.projectId)
    throw new Error("У бота нет доступа к указанному проекту");
  const targetProject = bot.projectId || requested;
  if (!targetProject)
    throw new Error("projectId: укажите проект (список возвращает ide.projects.list)");
  if (!botAllowsProject(bot, targetProject))
    throw new Error("У бота нет доступа к указанному проекту");
  const task = str(args.task);
  const roleId = str(args.role);
  const role = roleId ? await readAgentRole(roleId, targetProject) : undefined;
  if (roleId && !role) throw new Error(`Неизвестная или недоверенная роль: ${roleId}`);
  const catalog = listAgentBackends(targetProject);
  const routed = await resolveOptionalRoute(role?.routerId, {
    projectId: targetProject,
    message: task,
    roleId,
    allowedBackends: catalog
      .filter((item) => !item.builtin && isHostedAgent(item.id) && isAgentAvailable(item.id))
      .map((item) => item.id),
  });
  const itemId = str(args.itemId) || str(args.item) || undefined;
  if (itemId && !readBotItem(itemId, bot.id)) throw new NotFoundError("Обязательство не найдено");
  const picked = jobSelectionArgs(args.model, args.selection);
  const job = await launchProjectJob({
    projectId: targetProject,
    backend: str(args.agent),
    task,
    role,
    routed,
    selection: picked.selection,
    model: picked.model,
    isolate: args.isolate === true,
    origin: `${bot.agent}:${bot.projectId ?? ""}:${bot.homeChatId}`,
    botId: bot.id,
    itemId,
    unattended: false,
    externalBackendError: "Бот может делегировать только внешнему фоновому агенту",
  });
  if (itemId) {
    const item = readBotItem(itemId, bot.id);
    if (item) {
      const hasLink = item.links.some((link) => link.kind === "job" && link.id === job.id);
      await updateBotItemService(bot.id, itemId, {
        links: hasLink ? item.links : [...item.links, { kind: "job", id: job.id }],
        ...(item.status === "planned" ? { status: "working" } : {}),
      });
    }
  }
  return job;
}

async function jobForBot(
  context: { botId: string; projectId: string },
  args: Record<string, unknown>,
) {
  const id = str(args.job);
  if (!id) throw new Error("job: идентификатор задания");
  const bot = await readBot(context.botId);
  if (!bot) throw new Error("Бот не найден");
  const found = await readJob(id);
  if (!found) throw new NotFoundError("Задание не найдено");
  if (!botAllowsProject(bot, found.job.projectId))
    throw new Error("Задание принадлежит другому проекту");
  return found;
}

const toolCalls = (journal: { at: number; event: string; data: unknown }[], tail: number) => {
  const calls = new Map<string, Record<string, unknown>>();
  for (const entry of journal) {
    const data = (entry.data ?? {}) as Record<string, unknown>;
    const id = typeof data.id === "string" ? data.id : "";
    if (!id) continue;
    if (entry.event === "tool") {
      const input = typeof data.input === "string" ? data.input : JSON.stringify(data.input ?? "");
      calls.set(id, {
        name: typeof data.name === "string" ? data.name : "tool",
        input: input.slice(0, 1500),
        ...(input.length > 1500 ? { cut: true } : {}),
        at: entry.at,
      });
    } else if (entry.event === "tool-result" && calls.has(id)) {
      const call = calls.get(id)!;
      const output =
        typeof (data.output ?? data.error) === "string"
          ? String(data.output ?? data.error)
          : JSON.stringify(data.output ?? data.error ?? "");
      call.output = output.slice(0, 1500);
      if (output.length > 1500) call.cut = true;
      call.failed = !!data.error;
    }
  }
  return [...calls.values()].slice(-tail);
};

export const jobCommandSpecs: BotCommandSpec[] = [
  {
    id: "ide.agent.jobs.list",
    title: "Фоновые задания",
    description:
      "Возвращает фоновые задания доступных боту проектов (или указанного projectId): статус, запросы, файлы и начало итога.",
    arguments: { projectId: "ID проекта (опционально для универсального бота)" },
    run: async (args, context) => {
      const bot = await readBot(context.botId);
      if (!bot) throw new Error("Бот не найден");
      const requested = str(args.projectId);
      if (requested && !botAllowsProject(bot, requested))
        throw new Error("У бота нет доступа к указанному проекту");
      if (bot.projectId || requested) return listJobs(bot.projectId || requested);
      const projects = (await loadProjects()).filter((project) =>
        botAllowsProject(bot, project.id),
      );
      const lists = await Promise.all(projects.map((project) => listJobs(project.id)));
      return lists.flat();
    },
  },
  {
    id: "ide.agent.job.result",
    title: "Результат фонового задания",
    description:
      "Возвращает состояние и итог задания проекта, его файлы, ошибку и ожидающие запросы.",
    arguments: { job: "ID задания", wait: "Секунд ожидания изменения, до 45" },
    run: async (args, context) => {
      const id = str(args.job);
      const wait = Math.min(Math.max(Number(args.wait) || 0, 0), 45);
      const bot = await readBot(context.botId);
      if (!bot) throw new Error("Бот не найден");
      const found =
        wait > 0
          ? await waitForJob(id, Number(args.rev) || 0, wait)
          : await jobForBot(context, args);
      if (!found || !botAllowsProject(bot, found.job.projectId))
        throw new NotFoundError("Задание не найдено");
      return { ...found.job, resultPreview: answerPreview(found.job.result, 300) };
    },
  },
  {
    id: "ide.agent.job.diff",
    title: "Изменения фонового задания",
    description: "Возвращает файлы, git --stat и patch задания; используйте для сверки итога.",
    arguments: { job: "ID задания", limit: "Предел длины patch" },
    run: async (args, context) => {
      const { job } = await jobForBot(context, args);
      if (job.worktreeCleared)
        throw new Error("Изолированная копия удалена или передана другому заданию");
      const limit = Number(args.limit);
      const diff = await jobDiff(
        job.cwd,
        Number.isFinite(limit) && limit > 0 ? limit : undefined,
        job.base,
        job.dirty,
      );
      return { job: job.id, diff };
    },
  },
  {
    id: "ide.agent.job.log",
    title: "Вызовы инструментов задания",
    description: "Возвращает последние вызовы инструментов фонового задания и их результаты.",
    arguments: { job: "ID задания", tail: "Сколько последних вызовов вернуть" },
    run: async (args, context) => {
      const { job, journal } = await jobForBot(context, args);
      const tail = Math.min(Math.max(Math.trunc(Number(args.tail)) || 20, 1), 100);
      return { job: job.id, status: job.status, toolCalls: toolCalls(journal, tail) };
    },
  },
  {
    id: "ide.agent.job.start",
    title: "Делегировать фоновое задание",
    description:
      "Запускает существующее фоновое задание внешнего агента в проекте бота, с необязательной ролью, моделью, безопасным selection, изоляцией и связью с обязательством. model перекрывает selection.model, выбор роли и router; selection принимает только безопасные настройки модели и усилия и не меняет режим разрешений или подтверждения. Завершение разбудит бота; проверяйте итог через result/diff/log.",
    arguments: {
      task: "Полное задание агенту",
      agent: "ID внешнего агента",
      projectId: "ID проекта (обязателен для универсального бота; список даёт ide.projects.list)",
      role: "ID chat-роли проекта",
      model: "Модель задания: перекрывает selection.model, роль и router",
      selection:
        "Объект безопасных control id → value для модели и усилия; mode/permission-mode не принимаются",
      isolate: "true — изолированная git-копия",
      itemId: "Связанное обязательство",
    },
    run: (args, context) => startBotJob(context, args),
  },
];
