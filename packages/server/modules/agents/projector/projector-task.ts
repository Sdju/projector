import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { tool } from "ai";
import { z } from "zod";
import { os } from "@ai-projector/core/modules/os/index.ts";
import type { AgentTaskPatch } from "@ai-projector/core/modules/agent-task/index.ts";
import {
  renderRoleTemplate,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentEmitter, AgentSelection } from "../../agent/index.ts";
import { readAgentRole } from "../../agent-roles/index.ts";
import {
  candidateCooldownKey,
  markCandidateCooldown,
  resolveAgentRoute,
} from "../../agent-routers/index.ts";
import { recordTaskSpend } from "../../spend/index.ts";
import {
  createChatModel,
  envFallbackFromProcess,
  resolveOpenAIProvider,
} from "../../providers/index.ts";
import { streamProjectorAnswer, type ProjectorAnswerTarget } from "./projector-answer.ts";
import { budgetNote, turnBudget } from "./projector-budget.ts";
import { isForbiddenPath } from "./projector-guard.ts";

/** Task research budget; `PROJECTOR_TASK_MAX_STEPS`, `PROJECTOR_TASK_MAX_SECONDS` and `PROJECTOR_TASK_MAX_TOKENS` set it, 0 is no limit. */
export const TASK_LIMITS = {
  steps: Number(process.env.PROJECTOR_TASK_MAX_STEPS) || 0,
  seconds: Number(process.env.PROJECTOR_TASK_MAX_SECONDS) || 0,
  text: 80_000,
  tokens: Number(process.env.PROJECTOR_TASK_MAX_TOKENS) || 0,
} as const;

const TASK_PROMPT = `Ты Projector Task — read-only исследователь внутри проекта. Тебе дают описание и задачу; изучи проект и верни короткую сводку для основного агента.

Ты не меняешь файлы, не запускаешь команды, не пишешь в сеть и не просишь разрешений. У тебя есть только чтение: read_file, list_directory и search. Не выдумывай содержимое файлов: если нужного нет в проекте, скажи об этом.

Ответь по-русски, структурно и по делу: что нашёл, где именно (пути и строки), что важно для задачи и какие остались неясности. Не пересказывай процесс чтения.`;

export interface ProjectorTaskRequest {
  /** The tool call id, used as the task id in the chat. */
  id: string;
  description: string;
  prompt: string;
  /** A chat role to run the task as; `projector` only. */
  role?: string;
  cwd?: string;
  projectId?: string;
  signal?: AbortSignal;
  /** The chat's own selection, used when the task has no role of its own. */
  selection?: AgentSelection;
  /** The parent chat's role; inherited when the tool got no role id. */
  parentRole?: AgentRoleSnapshot;
  emit: AgentEmitter;
}

async function taskRole(request: ProjectorTaskRequest): Promise<{
  id?: string;
  name?: string;
  routerId?: string;
  selection: AgentSelection;
  prompt?: string;
  template?: boolean;
}> {
  const id = request.role?.trim();
  if (id) {
    const role = await readAgentRole(id, request.projectId);
    if (!role) throw new Error(`Неизвестная или недоверенная роль: ${id}`);
    if (role.kind !== "chat") throw new Error("Служебная роль не подходит для task");
    if (!role.routerId && role.agent !== "projector")
      throw new Error(`task работает на Projector, а роль «${role.name}» — на ${role.agent}`);
    return {
      id: role.id,
      name: role.name,
      ...(role.routerId ? { routerId: role.routerId } : {}),
      selection: role.selection,
      ...(role.prompt ? { prompt: role.prompt } : {}),
      ...(role.template ? { template: true } : {}),
    };
  }
  const inherited = request.parentRole;
  return {
    ...(inherited?.roleId ? { id: inherited.roleId } : {}),
    ...(inherited?.name ? { name: inherited.name } : {}),
    ...(inherited?.routerId ? { routerId: inherited.routerId } : {}),
    selection: inherited?.selection ?? {},
    ...(inherited?.prompt ? { prompt: inherited.prompt } : {}),
    ...(inherited?.template ? { template: true } : {}),
  };
}

async function inside(
  cwd: string | undefined,
  path: string,
): Promise<{ root: string; full: string }> {
  const root = await realpath(resolve(cwd ?? process.cwd()));
  const full = await realpath(resolve(root, path || "."));
  const rel = relative(root, full) || ".";
  if (rel.split(/[\\/]/).includes(".git") || isForbiddenPath(rel, root))
    throw new Error("Путь вне проекта или похож на секрет");
  return { root, full };
}

function clip(text: string, max = TASK_LIMITS.text): { text: string; truncated: boolean } {
  return text.length > max
    ? { text: `${text.slice(0, max)}\n…`, truncated: true }
    : { text, truncated: false };
}

function taskTools(cwd: string | undefined, signal: AbortSignal | undefined) {
  return {
    read_file: tool({
      description:
        "Прочитать текстовый файл проекта. Путь относительный; секреты и выход за проект запрещены.",
      inputSchema: z.object({
        path: z.string().describe("Путь к файлу относительно проекта"),
      }),
      execute: async ({ path }) => {
        const { full } = await inside(cwd, path);
        const info = await stat(full);
        if (info.size > 2_000_000) throw new Error("Файл слишком большой для task");
        const text = await readFile(full, "utf8");
        return { path, ...clip(text) };
      },
    }),
    list_directory: tool({
      description: "Показать содержимое папки проекта: имена файлов и папок. Секреты пропускаются.",
      inputSchema: z.object({
        path: z
          .string()
          .optional()
          .describe("Путь к папке относительно проекта; по умолчанию корень"),
      }),
      execute: async ({ path }) => {
        const { root, full } = await inside(cwd, path ?? ".");
        const entries = await readdir(full, { withFileTypes: true });
        const items = entries
          .map((entry) => {
            const child = join(full, entry.name);
            const rel = relative(root, child) || entry.name;
            return {
              name: entry.name,
              path: rel,
              type: entry.isDirectory() ? "dir" : "file",
              forbidden:
                entry.isSymbolicLink() ||
                rel.split(/[\\/]/).includes(".git") ||
                isForbiddenPath(rel, root),
            };
          })
          .filter((item) => !item.forbidden)
          .sort(
            (a, b) =>
              Number(b.type === "dir") - Number(a.type === "dir") || a.name.localeCompare(b.name),
          )
          .slice(0, 200)
          .map(({ forbidden: _forbidden, ...item }) => item);
        return { path: relative(root, full) || ".", items };
      },
    }),
    search: tool({
      description:
        "Найти текст в проекте через ripgrep. Возвращает строки с путями и номерами; секреты исключены.",
      inputSchema: z.object({
        query: z.string().min(1).max(500),
        path: z
          .string()
          .optional()
          .describe("Папка или файл относительно проекта; по умолчанию корень"),
      }),
      execute: async ({ query, path }) => {
        const { root, full } = await inside(cwd, path ?? ".");
        const target = relative(root, full) || ".";
        const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
        const command = [
          "rg",
          "--no-config",
          "--line-number",
          "--no-heading",
          "--color",
          "never",
          "--max-count",
          "200",
          "--glob",
          quote("!**/.env*"),
          "--glob",
          quote("!**/*.pem"),
          "--glob",
          quote("!**/*.key"),
          "--glob",
          quote("!**/.ssh/**"),
          "-e",
          quote(query),
          quote(target),
        ].join(" ");
        const result = await os.tools.runBash(command, {
          cwd: root,
          signal,
        });
        return {
          query,
          path: target,
          exitCode: result.exitCode,
          ...clip(result.stdout || result.stderr),
        };
      },
    }),
  };
}

export interface ProjectorTaskResult {
  text: string;
  role?: string;
}

/** Binds the current chat's model and role to the `task` tool without leaking run options into it. */
export function taskRunnerFor(options: {
  cwd?: string;
  projectId?: string;
  selection?: AgentSelection;
  role?: AgentRoleSnapshot;
  signal?: AbortSignal;
  emit: AgentEmitter;
}) {
  return (request: { id: string; description: string; prompt: string; role?: string }) =>
    runProjectorTask({
      ...request,
      cwd: options.cwd,
      projectId: options.projectId,
      selection: options.selection,
      parentRole: options.role,
      signal: options.signal,
      emit: options.emit,
    });
}

/** One read-only subagent call: its own model context, reading tools and a summary back to the parent. */
export async function runProjectorTask(
  request: ProjectorTaskRequest,
): Promise<ProjectorTaskResult> {
  const startedAt = Date.now();
  const patch = (value: AgentTaskPatch) => request.emit("task", value);
  const role = await taskRole(request);
  const selection = { ...request.selection, ...role.selection };
  let routerCooldownSeconds: number | undefined;
  let targets: ProjectorAnswerTarget[];
  if (role.routerId) {
    const routed = await resolveAgentRoute(
      role.routerId,
      {
        message: `${request.description}\n\n${request.prompt}`,
        roleId: role.id,
        projectId: request.projectId,
        allowedBackends: ["projector"],
      },
      { isBackend: (id) => id === "projector", assertRunnable: () => {} },
    );
    routerCooldownSeconds = routed.router.cooldownSeconds;
    targets = routed.targets
      .filter((item) => item.resolvedProvider !== undefined)
      .map((item) => ({
        candidateId: item.candidate.id,
        label: item.candidate.label,
        resolved: item.resolvedProvider!,
        wantedThinking: item.selection.thinking,
        reason: item.reason,
      }));
  } else {
    const [providerId, ...rest] = (selection.provider || "").split(":");
    const resolved = await resolveOpenAIProvider({
      providerId,
      model: rest.join(":"),
      fallback: envFallbackFromProcess(),
    });
    targets = [{ resolved }];
  }
  const resolved = targets[0]!.resolved;
  const timeout =
    TASK_LIMITS.seconds > 0 ? AbortSignal.timeout(TASK_LIMITS.seconds * 1_000) : undefined;
  const signal = request.signal
    ? timeout
      ? AbortSignal.any([request.signal, timeout])
      : request.signal
    : timeout;

  patch({
    id: request.id,
    kind: "agent",
    title: request.description.trim().slice(0, 120),
    status: "running",
    background: false,
    subagent: role.name ?? "Projector task",
    model: resolved.modelName,
    prompt: request.prompt.slice(0, 2_000),
    tool: "task",
    startedAt,
  });
  try {
    const taskSystem = role.prompt
      ? role.template
        ? renderRoleTemplate(role.prompt, {
            system: TASK_PROMPT,
            project: `Проект: ${request.cwd ?? process.cwd()}`,
            role: `Роль «${role.name ?? "Projector"}»`,
            features: "",
            widgets: "",
            memory: "",
            skills: "",
            mcp: "",
            summary: "",
          }).trim()
        : `${TASK_PROMPT}\n\nИнструкции роли «${role.name ?? "Projector"}»:\n${role.prompt}`
      : TASK_PROMPT;
    let routeError = "";
    const budget = turnBudget(TASK_LIMITS);
    const answer = await streamProjectorAnswer({
      targets,
      modelFor: (target, id) => createChatModel(target, id),
      allowProviderFallback: !role.routerId,
      wanted: selection.thinking,
      ...(TASK_LIMITS.tokens > 0 ? { maxOutputTokens: TASK_LIMITS.tokens } : {}),
      system: taskSystem,
      messages: [
        {
          role: "user",
          content: `Проект: ${request.cwd ?? process.cwd()}\n\n${request.description}\n\n${request.prompt}`,
        },
      ],
      tools: taskTools(request.cwd, signal),
      input: { pending: false, take: () => [], close: () => {} },
      budget,
      options: {
        abort: signal,
        emit: (event, data) => {
          if (event === "error" && data && typeof data === "object") {
            routeError = String((data as { error?: unknown }).error ?? "");
          }
          if (event === "status" && data && typeof data === "object") {
            const status = data as { phase?: unknown; model?: unknown };
            if (status.phase === "fallback" && typeof status.model === "string") {
              patch({ id: request.id, model: status.model });
            }
          }
        },
      },
      onLimit: (failedTarget, failure) => {
        if (!role.routerId) return;
        const key = candidateCooldownKey("projector", {
          provider: `${failedTarget.resolved.id}:${failedTarget.resolved.modelName}`,
        });
        markCandidateCooldown(key, {
          cooldownSeconds: routerCooldownSeconds,
          resetAt: failure.resetAt,
        });
      },
    });
    if (!answer) throw new Error(routeError || "Task не вернул ответ");
    let text = answer.text.trim();
    if (!text) throw new Error("Task не вернул ответ");
    const stopped = budget.reason();
    if (stopped) text += budgetNote(stopped, TASK_LIMITS);
    for (const usage of answer.requests) {
      recordTaskSpend("task", usage, answer.price, {
        provider: answer.resolved.id,
        model: answer.resolved.modelName,
      });
    }
    patch({
      id: request.id,
      status: "done",
      summary: text.replace(/\s+/g, " ").slice(0, 400),
      endedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      tools: answer.steps.reduce((count, step) => count + step.toolCalls.length, 0),
    });
    return { text, ...(role.name ? { role: role.name } : {}) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Task завершился с ошибкой";
    patch({
      id: request.id,
      status: request.signal?.aborted ? "stopped" : "error",
      summary: message.slice(0, 400),
      endedAt: Date.now(),
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }
}
