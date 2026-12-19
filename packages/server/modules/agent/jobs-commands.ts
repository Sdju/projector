import type { JobSnapshot } from "./jobs-continuation-store.ts";
import { mergeLists, type CommandList } from "./run-commands.ts";
import { randomUUID } from "node:crypto";
import { requestIdeCommand } from "../ide/index.ts";
import type { CommandRequest } from "./command-bridge.ts";
import { jobDiff } from "./jobs-diff.ts";
import type { AgentJob } from "./jobs-store.ts";
import { listJobs, readJob } from "./jobs.ts";

interface JobCommand {
  id: string;
  title: string;
  description: string;
  arguments?: Record<string, string>;
}

const JOB_COMMANDS: JobCommand[] = [
  {
    id: "ide.agent.jobs.list",
    title: "Фоновые задания агентов",
    description: "Возвращает список фоновых заданий проекта.",
  },
  {
    id: "ide.agent.job.result",
    title: "Результат фонового задания",
    description: "Возвращает статус, итог, ошибку и список файлов фонового задания.",
    arguments: { job: "ID задания" },
  },
  {
    id: "ide.agent.job.diff",
    title: "Изменения фонового задания",
    description: "Возвращает diff изменений, внесённых фоновым заданием.",
    arguments: { job: "ID задания", limit: "Предел длины patch" },
  },
  {
    id: "ide.agent.job.log",
    title: "Журнал фонового задания",
    description: "Возвращает последние вызовы инструментов фонового задания.",
    arguments: { job: "ID задания", tail: "Сколько последних вызовов вернуть" },
  },
];

function summarizeJob(
  job: Pick<AgentJob, "id" | "backend" | "status" | "task" | "files" | "error" | "worktree"> & {
    result?: string;
    resultPreview?: string;
  },
) {
  return {
    job: job.id,
    backend: job.backend,
    status: job.status,
    task: job.task,
    files: job.files,
    result: job.result ?? job.resultPreview ?? "",
    ...(job.error ? { error: job.error } : {}),
    ...(job.worktree ? { worktree: job.worktree } : {}),
  };
}

async function runServerJobCommand(
  projectId: string,
  command: string,
  rawArgs: unknown,
  snapshot?: JobSnapshot,
): Promise<unknown> {
  if (command === "ide.agent.jobs.list") return (await listJobs(projectId)).map(summarizeJob);
  const args =
    rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};
  const id = typeof args.job === "string" ? args.job.trim() : "";
  if (!id) throw new Error("job: идентификатор задания");
  const saved = snapshot?.job.id === id ? snapshot : undefined;
  if (saved && command === "ide.agent.job.result") return summarizeJob(saved.job);
  const tail = Math.min(Math.max(Math.trunc(Number(args.tail)) || 40, 1), 200);
  if (saved && command === "ide.agent.job.log")
    return { job: id, status: saved.job.status, toolCalls: saved.tools.slice(-tail) };
  const entry = await readJob(id);
  if (!entry || entry.job.projectId !== projectId) throw new Error("Задание не найдено");
  const { job, journal } = entry;
  switch (command) {
    case "ide.agent.job.result":
      return summarizeJob(job);
    case "ide.agent.job.diff": {
      if (saved && saved.job.messageId !== job.messageId)
        throw new Error("Задание уже продолжено. Diff предыдущего хода недоступен");
      if (job.worktreeCleared) throw new Error("Изолированная копия удалена или передана");
      const limit = typeof args.limit === "number" && args.limit > 0 ? args.limit : undefined;
      const diff = await jobDiff(job.cwd, limit, job.base, job.dirty);
      if (saved && (await readJob(id))?.job.messageId !== saved.job.messageId)
        throw new Error("Задание уже продолжено. Diff предыдущего хода недоступен");
      return { job: id, diff };
    }
    case "ide.agent.job.log": {
      const toolCalls = journal
        .filter((item) => item.event === "tool" || item.event === "tool-result")
        .slice(-tail);
      return { job: id, status: job.status, toolCalls };
    }
    default:
      throw new Error("Команда не зарегистрирована");
  }
}

/** Read-only job inspection works without a page. Other commands still require the IDE. */
export function buildContinuationCommands(
  projectId: string,
  snapshot?: JobSnapshot,
): (request: CommandRequest) => Promise<unknown> {
  const session = `job-continue:${randomUUID()}`;
  const scope = `editor:${projectId}`;
  const context = { surface: "editor", projectId };
  return async (request) => {
    if (request.operation === "list") {
      const query = (request.query ?? "").trim().toLowerCase();
      const commands = JOB_COMMANDS.filter((item) =>
        `${item.id} ${item.title} ${item.description}`.toLowerCase().includes(query),
      ).map((item) => ({ ...item, scope }));
      if (commands.length) {
        const own = { scopes: [{ id: scope, context }], commands };
        if (commands.some((item) => item.id === query)) return own;
        const page = await requestIdeCommand(projectId, session, request, 500).catch(
          () => undefined,
        );
        return mergeLists(own, page as CommandList | undefined);
      }
    }
    const spec = JOB_COMMANDS.find((item) => item.id === request.command);
    if (spec) {
      if (request.scope !== scope) throw new Error("Область недоступна в текущем проекте");
      if (request.operation === "describe") return { ...spec, scope, context };
      return runServerJobCommand(projectId, spec.id, request.args, snapshot);
    }
    return requestIdeCommand(projectId, session, request, 15_000);
  };
}
