import { commandArgs } from "../../../../ui/commands/index.ts";
import type { WorkspaceCapability } from "../../../../workspace-api/index.ts";
import {
  assertReviewJobIsolate,
  resolveReviewJobExecutor,
  reviewJobKey,
  startReviewJob,
} from "./review-job.ts";
import type { ReviewSession } from "./review-session.ts";

export interface ReviewJobCommandContext {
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
}

interface ReviewJobLaunch {
  job: string;
  status?: string;
  comments: number;
  reused?: boolean;
}

/** In-flight review job launches per session, so double clicks share one request. */
const pendingJobLaunches = new WeakMap<
  ReviewSession,
  { key: string; promise: Promise<ReviewJobLaunch> }
>();

function reviewSelectionArg(args: Record<string, unknown>, key: "agent" | "role") {
  const value = args[key];
  if (value !== undefined && typeof value !== "string")
    throw new Error(`${key} должен быть строкой`);
  return typeof value === "string" ? value.trim() : "";
}

/** Review commands that turn the remark batch into a separate background job. */
export function registerReviewJobCommands(ctx: ReviewJobCommandContext) {
  const { review, register } = ctx;
  register(
    "ide.review.toJob",
    "Отправить замечания ревью фоновым заданием",
    async (value): Promise<unknown> => {
      const args = commandArgs(value);
      const comments = review.comments.value.map((comment) => ({ ...comment }));
      if (!comments.length) throw new Error("Нет замечаний");
      assertReviewJobIsolate(args);
      const role = reviewSelectionArg(args, "role");
      const agent = reviewSelectionArg(args, "agent");
      if (!role && !agent) {
        review.openJobDialog();
        return { dialog: true, comments: comments.length };
      }
      const selectionKey = `${role}|${agent.toLowerCase()}`;
      const active = pendingJobLaunches.get(review);
      if (active) {
        if (active.key === selectionKey) return active.promise;
        throw new Error("Запуск фонового задания уже идёт");
      }
      review.jobError.value = "";
      review.jobStarting.value = true;
      const launch = (async (): Promise<ReviewJobLaunch> => {
        try {
          const executor = await resolveReviewJobExecutor(ctx.projectId, args);
          const key = reviewJobKey(comments, executor);
          if (review.job.value?.key === key) {
            review.closeJobDialog();
            review.openJob(review.job.value.id);
            return { job: review.job.value.id, reused: true, comments: comments.length };
          }
          const started = await startReviewJob(ctx.projectId, executor, comments);
          review.job.value = {
            id: started.id,
            key,
            executor: executor.title,
            createdAt: Date.now(),
          };
          review.closeJobDialog();
          review.openJob(started.id);
          return { job: started.id, status: started.status, comments: comments.length };
        } catch (error) {
          const failure =
            error instanceof Error ? error : new Error("Не удалось запустить фоновое задание");
          review.jobError.value = failure.message;
          throw failure;
        } finally {
          review.jobStarting.value = false;
          if (pendingJobLaunches.get(review)?.key === selectionKey) {
            pendingJobLaunches.delete(review);
          }
        }
      })();
      pendingJobLaunches.set(review, { key: selectionKey, promise: launch });
      return launch;
    },
    () => review.comments.value.length > 0 && !review.jobStarting.value,
    "agent",
    {
      description:
        "Отправляет все замечания текущего ревью отдельным фоновым заданием выбранному исполнителю: внешнему агенту или chat-роли без изолированной копии. Задание идёт в текущей папке проекта, а не в копии от HEAD, поэтому агент видит незакоммиченные правки; изолированные роли отклоняются. Текст задания совпадает с formatReviewMessage. Без agent и role открывает диалог выбора исполнителя с предупреждением. Повторный запуск той же пачки тем же исполнителем открывает уже созданное задание, не создавая дубль; при ошибке замечания сохраняются. После успеха открывается вкладка задания.",
      arguments: {
        agent: "id внешнего агента; необязателен, если указан role",
        role: "id chat-роли из ide.agent.roles.chat.list без isolate",
      },
    },
  );
  register(
    "ide.review.job.open",
    "Открыть фоновое задание ревью",
    (value) => {
      const args = commandArgs(value);
      if (args.job !== undefined && typeof args.job !== "string")
        throw new Error("job должен быть строкой");
      const id =
        typeof args.job === "string" && args.job.trim() ? args.job.trim() : review.job.value?.id;
      if (!id) throw new Error("Фоновое задание ревью ещё не запускалось");
      review.openJob(id);
      return { job: id };
    },
    () => Boolean(review.job.value?.id),
    "agent",
    {
      description:
        "Открывает вкладку фонового задания, которое ревью запустило последним; можно указать job явно.",
      arguments: { job: "Идентификатор задания; по умолчанию последнее задание ревью" },
    },
  );
  register(
    "ide.review.toJob.cancel",
    "Закрыть выбор исполнителя ревью",
    () => {
      review.closeJobDialog();
      return { closed: true };
    },
    () => review.jobDialogOpen.value,
    "agent",
    {
      description: "Закрывает диалог выбора исполнителя фонового задания ревью без запуска.",
      palette: false,
    },
  );
}
