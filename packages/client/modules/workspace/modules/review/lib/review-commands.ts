import { commandArgs } from "../../../../ui/commands/index.ts";
import { attachChipsToChat, attachTextToChat } from "../../../../agent/index.ts";
import type { WorkspaceCapability } from "../../../../workspace-api/index.ts";
import { registerReviewJobCommands } from "./review-job-commands.ts";
import { formatReviewMessage, reviewChips } from "./review-message.ts";
import { isReviewCommentStatus, type ReviewRange, type ReviewSession } from "./review-session.ts";

export interface ReviewCommandContext {
  projectId: string;
  review: ReviewSession;
  register: (
    id: string,
    title: string,
    run: (args?: unknown) => unknown,
    enabled: (args?: unknown) => boolean,
    requires?: WorkspaceCapability,
    meta?: {
      description?: string;
      arguments?: Record<string, string>;
      palette?: boolean;
    },
  ) => unknown;
  /** Opens or focuses the review tab. */
  openTab: () => void;
  /** Opens the file or diff the remark belongs to, with the lines selected. */
  openFile: (path: string, from: number, to: number, staged?: boolean) => unknown;
  /** Runs a workspace command, for opening a chat when none is open. */
  run: (id: string, args?: unknown) => Promise<unknown>;
}

function integerArg(value: unknown, key: string) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1)
    throw new Error(`${key}: нужно целое число от 1`);
  return value;
}

function rangeFrom(args: Record<string, unknown>, fallback?: ReviewRange): ReviewRange {
  const path = typeof args.path === "string" ? args.path : fallback?.path;
  const from = integerArg(args.from, "from") ?? fallback?.from;
  const to = integerArg(args.to, "to") ?? (args.from !== undefined ? from : fallback?.to);
  if (!path || !from || !to) throw new Error("Укажите path, from и to");
  if (args.staged !== undefined && typeof args.staged !== "boolean")
    throw new Error("staged должен быть boolean");
  if (args.snippet !== undefined && typeof args.snippet !== "string")
    throw new Error("snippet должен быть строкой");
  return {
    path,
    from,
    to,
    staged: typeof args.staged === "boolean" ? args.staged : fallback?.staged,
    snippet: typeof args.snippet === "string" ? args.snippet : fallback?.snippet,
  };
}

/** Commands of a local change review: remarks, the summary tab and sending them to chat. */
export function registerReviewCommands(ctx: ReviewCommandContext) {
  const { review, register } = ctx;
  register(
    "ide.review.open",
    "Открыть ревью",
    () => {
      ctx.openTab();
      return { comments: review.comments.value.length };
    },
    () => true,
    "git",
    {
      description:
        "Открывает вкладку со списком замечаний текущего ревью. Повторный вызов фокусирует её.",
    },
  );
  register(
    "ide.review.comment.add",
    "Добавить замечание ревью",
    (value) => {
      const args = commandArgs(value);
      if (args.text !== undefined && typeof args.text !== "string")
        throw new Error("text должен быть строкой");
      const range = rangeFrom(args, review.composing.value);
      const text = typeof args.text === "string" ? args.text : undefined;
      if (text !== undefined) return review.add({ ...range, text });
      ctx.openFile(range.path, range.from, range.to, range.staged);
      review.begin(range);
      return { composing: range };
    },
    () => true,
    "git",
    {
      description:
        "Добавляет замечание к строкам файла в текущем ревью. С text записывает сразу; без text открывает встроенное поле ввода под строками.",
      arguments: {
        path: "Путь относительно корня проекта",
        from: "Первая строка (с 1)",
        to: "Последняя строка; по умолчанию совпадает с from",
        text: "Текст замечания; без него откроется встроенный ввод",
        staged: "true — diff индекса, false — рабочей копии",
        snippet: "Необязательный фрагмент комментируемых строк",
      },
    },
  );
  register(
    "ide.review.comment.update",
    "Изменить замечание ревью",
    (value) => {
      const args = commandArgs(value);
      if (typeof args.id !== "string" || !args.id) throw new Error("Укажите id замечания");
      if (typeof args.text !== "string") throw new Error("Укажите новый текст замечания");
      return review.update(args.id, args.text);
    },
    () => review.comments.value.length > 0,
    "git",
    {
      description: "Изменяет текст существующего замечания ревью по его идентификатору.",
      arguments: {
        id: "Идентификатор замечания",
        text: "Новый текст замечания",
      },
    },
  );
  register(
    "ide.review.comment.status",
    "Изменить статус замечания ревью",
    (value) => {
      const args = commandArgs(value);
      if (typeof args.id !== "string" || !args.id) throw new Error("Укажите id замечания");
      if (!isReviewCommentStatus(args.status))
        throw new Error("status должен быть open, fixed или accepted");
      return review.setStatus(args.id, args.status);
    },
    () => review.comments.value.length > 0,
    "git",
    {
      description:
        "Меняет статус замечания ревью: открыто (open), исправлено (fixed) или принято (accepted).",
      arguments: {
        id: "Идентификатор замечания",
        status: "open | fixed | accepted",
      },
    },
  );
  register(
    "ide.review.file.viewed",
    "Отметить файл просмотренным в ревью",
    (value) => {
      const args = commandArgs(value);
      if (typeof args.path !== "string" || !args.path.trim()) throw new Error("Укажите путь файла");
      const signature = typeof args.signature === "string" ? args.signature : undefined;
      const viewed =
        typeof args.viewed === "boolean" ? args.viewed : !review.isViewed(args.path, signature);
      return { path: args.path, viewed: review.setViewed(args.path, viewed, signature) };
    },
    () => true,
    "git",
    {
      description:
        "Ставит или снимает отметку «просмотрено» для файла в текущем ревью; при передаче signature отметка автоматически сбрасывается после изменения файла.",
      arguments: {
        path: "Путь относительно корня проекта",
        viewed: "true — просмотрено, false — снять отметку; без аргумента переключает",
        signature: "Необязательная сигнатура версии файла для автоматического сброса",
      },
    },
  );
  register(
    "ide.review.comment.remove",
    "Удалить замечание ревью",
    (value) => {
      const id = commandArgs(value).id;
      if (typeof id !== "string" || !id) throw new Error("Укажите id замечания");
      review.remove(id);
      return { id };
    },
    () => review.comments.value.length > 0,
    "git",
    {
      description: "Удаляет замечание по идентификатору из списка ревью или встроенной карточки.",
      arguments: { id: "Идентификатор замечания" },
    },
  );
  register(
    "ide.review.comment.open",
    "Перейти к замечанию ревью",
    (value) => {
      const id = commandArgs(value).id;
      if (typeof id !== "string" || !id) throw new Error("Укажите id замечания");
      const comment = review.comment(id);
      if (!comment) throw new Error("Замечание не найдено");
      ctx.openFile(comment.path, comment.from, comment.to, comment.staged);
      return { path: comment.path, from: comment.from, to: comment.to };
    },
    () => review.comments.value.length > 0,
    "git",
    {
      description: "Открывает файл или diff на строках замечания.",
      arguments: { id: "Идентификатор замечания" },
    },
  );
  register(
    "ide.review.clear",
    "Очистить замечания ревью",
    () => ({ removed: review.clear() }),
    () => review.comments.value.length > 0,
    "git",
    {
      description: "Удаляет все замечания текущего ревью.",
    },
  );
  register(
    "ide.review.toChat",
    "Отправить замечания ревью в чат",
    async (value) => {
      const args = commandArgs(value);
      if (args.chat !== undefined && typeof args.chat !== "string")
        throw new Error("chat должен быть строкой");
      const comments = review.comments.value;
      const text = formatReviewMessage(comments);
      await attachChipsToChat(ctx.projectId, reviewChips(comments), {
        chat: args.chat,
        run: ctx.run,
      });
      await attachTextToChat(ctx.projectId, text, { chat: args.chat, run: ctx.run });
      review.markSent();
      return { comments: comments.length };
    },
    () => review.comments.value.length > 0,
    "agent",
    {
      description:
        "Кладёт все замечания текущего ревью в поле ввода открытого чата агента, не отправляя сообщение: чипы файлов с диапазонами строк и текст замечаний. Пользователь отправляет сам. Целевой чат — видимый, иначе последний; если чатов нет, открывается новый.",
      arguments: { chat: "Ключ чата из ide.agent.chats.list; без него — чат в использовании" },
    },
  );
  registerReviewJobCommands({ projectId: ctx.projectId, review, register });
  register(
    "ide.review.agent.run",
    "Запустить ревью агентом",
    async (value) => {
      const args = commandArgs(value);
      if (
        args.scope !== undefined &&
        args.scope !== "auto" &&
        args.scope !== "all" &&
        args.scope !== "staged" &&
        args.scope !== "working"
      ) {
        throw new Error("scope должен быть auto, staged, working или all");
      }
      if (args.focus !== undefined && typeof args.focus !== "string")
        throw new Error("focus должен быть строкой");
      if (args.backend !== undefined && typeof args.backend !== "string")
        throw new Error("backend должен быть строкой");
      if (args.role !== undefined && typeof args.role !== "string")
        throw new Error("role должен быть строкой");
      if (args.router !== undefined && typeof args.router !== "string")
        throw new Error("router должен быть строкой");
      if (args.replace !== undefined && typeof args.replace !== "boolean")
        throw new Error("replace должен быть boolean");
      ctx.openTab();
      const run = await review.startAgentReview({
        scope: args.scope,
        focus: args.focus,
        backend: args.backend,
        role: args.role,
        router: args.router,
        replace: args.replace,
      });
      return run ? { runId: run.id, workflowId: run.workflowId, status: run.status } : {};
    },
    () => !review.agentRunning.value,
    "git",
    {
      description:
        "Запускает workflow слота review.diff для автоматического ревью текущих изменений Git агентом и добавляет найденные замечания во вкладку ревью.",
      arguments: {
        scope:
          "auto | staged | working | all — какие изменения проверять (по умолчанию auto: Staged, иначе рабочая копия)",
        focus: "Дополнительные инструкции: на что обратить внимание",
        backend: "Необязательный id агента",
        role: "Необязательная роль агента",
        router: "Необязательный маршрутизатор агента",
        replace: "true — заменить существующие замечания новыми после завершения",
      },
    },
  );
  register(
    "ide.review.agent.stop",
    "Остановить ревью агентом",
    async () => {
      const run = await review.stopAgentReview();
      return run ? { runId: run.id, status: run.status } : {};
    },
    () => review.agentRunning.value,
    "git",
    {
      description: "Останавливает выполняющийся запуск workflow ревью агентом.",
    },
  );
  register(
    "ide.review.workflow.open",
    "Открыть запуск workflow ревью",
    () => {
      review.openWorkflowRun();
      return { runId: review.agentRun.value?.id };
    },
    () => Boolean(review.agentRun.value),
    "git",
    {
      description: "Открывает вкладку текущего или последнего запуска workflow ревью.",
    },
  );
  register(
    "ide.review.workflow.slots",
    "Настроить слот workflow ревью",
    () => {
      review.openWorkflowSlots();
      return { slot: "review.diff" };
    },
    () => true,
    "git",
    {
      description:
        "Открывает настройки слотов workflow IDE для выбора или форка сценария review.diff.",
    },
  );
}
