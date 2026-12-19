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
import {
  budgetNote,
  streamProjectorAnswer,
  turnBudget,
  type ProjectorAnswerTarget,
} from "./modules/context/index.ts";
import { createFileTools, FILE_TEXT_LIMIT } from "./modules/tools/index.ts";

/** Task research budget; `PROJECTOR_TASK_MAX_STEPS`, `PROJECTOR_TASK_MAX_SECONDS` and `PROJECTOR_TASK_MAX_TOKENS` set it, 0 is no limit. */
export const TASK_LIMITS = {
  steps: Number(process.env.PROJECTOR_TASK_MAX_STEPS) || 0,
  seconds: Number(process.env.PROJECTOR_TASK_MAX_SECONDS) || 0,
  text: FILE_TEXT_LIMIT,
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

function taskTools(cwd: string | undefined, signal: AbortSignal | undefined) {
  return createFileTools({ cwd, signal, writable: false });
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
  const thinking = selection.thinking?.trim();
  const params =
    thinking && thinking !== "off" && thinking !== "none" && thinking !== "false"
      ? thinking
      : undefined;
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
    ...(params ? { params } : {}),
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
      modelFor: (target, id) => createChatModel(target, id, false, `task:${request.id}`),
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
            const error = (data as { error?: unknown }).error;
            routeError =
              typeof error === "string" ? error : error instanceof Error ? error.message : "";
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
