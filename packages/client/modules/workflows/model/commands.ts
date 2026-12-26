import type {
  WorkflowRunControlRequest,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";
import { useId } from "vue";
import { useCommandScope } from "../../ui/commands/index.ts";
import {
  answerWorkflowRun,
  controlWorkflowRun,
  fetchWorkflowCatalog,
  fetchWorkflowRuns,
  forkWorkflowScript,
  setWorkflowSlot,
  startWorkflowRun,
} from "../api/client.ts";

export interface WorkflowCommandHandlers {
  scopeId?: string;
  projectId: () => string | undefined;
  refresh: () => Promise<void>;
  selectRun: (runId: string) => Promise<void>;
}

export function registerWorkflowCommands(handlers: WorkflowCommandHandlers): void {
  const { scope } = useCommandScope(`${handlers.scopeId ?? "workflows:panel"}:${useId()}`, () => ({
    surface: "workflows",
    projectId: handlers.projectId() ?? null,
  }));

  scope.registerCommand({
    id: "ide.workflows.list",
    title: "Список Workflows",
    description: "Возвращает каталог доступных workflows, слоты IDE и текущие привязки.",
    run: () => fetchWorkflowCatalog(handlers.projectId()),
  });

  scope.registerCommand({
    id: "ide.workflow.runs.list",
    title: "Список запусков Workflows",
    description: "Возвращает список запусков workflows для текущего проекта.",
    run: () => fetchWorkflowRuns({ projectId: handlers.projectId() }),
  });

  scope.registerCommand({
    id: "ide.workflow.run",
    title: "Запустить Workflow",
    description:
      "Запускает workflow по id. Аргументы: { workflowId, input?, resumeFromRunId?, fromStepId? }.",
    run: async (args: unknown) => {
      const payload = (args ?? {}) as {
        workflowId?: string;
        input?: unknown;
        resumeFromRunId?: string;
        fromStepId?: string;
      };
      if (!payload.workflowId) throw new Error("Укажите workflowId");
      const run = await startWorkflowRun({
        workflowId: payload.workflowId,
        projectId: handlers.projectId(),
        input: payload.input,
        resumeFromRunId: payload.resumeFromRunId,
        fromStepId: payload.fromStepId,
      });
      await handlers.refresh();
      await handlers.selectRun(run.id);
      return run;
    },
  });

  const controlSpecs = [
    [
      "stop",
      "stop",
      "Остановить запуск Workflow",
      "Останавливает активный или приостановленный запуск workflow.",
      { runId: "ID запуска", rev: "Ревизия запуска", requestId: "Ключ идемпотентности" },
    ],
    [
      "pause",
      "pause",
      "Приостановить запуск Workflow",
      "Ставит активный запуск workflow на паузу на границе шагов.",
      { runId: "ID запуска", rev: "Ревизия запуска", requestId: "Ключ идемпотентности" },
    ],
    [
      "resume",
      "resume",
      "Продолжить запуск Workflow",
      "Продолжает приостановленный или прерванный запуск без повтора завершённых шагов.",
      { runId: "ID запуска", rev: "Ревизия запуска", requestId: "Ключ идемпотентности" },
    ],
    [
      "retryStep",
      "retry",
      "Повторить шаг Workflow",
      "Повторяет выбранный шаг с сохранением чекпоинтов.",
      {
        runId: "ID запуска",
        fromStepId: "ID шага для повтора",
        stepOverrides: "Переопределения исполнителей по stepId",
        rev: "Ревизия запуска",
        requestId: "Ключ идемпотентности",
      },
    ],
    [
      "changeExecutor",
      "change-executor",
      "Сменить исполнителя шага Workflow",
      "Меняет роль/бэкенд/модель для шага workflow.",
      {
        runId: "ID запуска",
        stepId: "ID шага",
        executor: "Параметры исполнителя (role/backend/model)",
        retry: "Повторить сразу (false сохраняет на паузе)",
        rev: "Ревизия запуска",
        requestId: "Ключ идемпотентности",
      },
    ],
  ] as const;

  for (const [cmd, action, title, description, argsSpec] of controlSpecs) {
    scope.registerCommand({
      id: `ide.workflow.${cmd}`,
      title,
      description,
      arguments: argsSpec,
      run: async (args: unknown) => {
        const { runId, ...rest } = (args ?? {}) as Record<string, unknown> & { runId?: string };
        if (!runId) throw new Error("Укажите runId");
        const run = await controlWorkflowRun(runId, {
          ...rest,
          action,
        } as WorkflowRunControlRequest);
        await handlers.refresh();
        if (run.id !== runId) await handlers.selectRun(run.id);
        return run;
      },
    });
  }

  scope.registerCommand({
    id: "ide.workflow.answer",
    title: "Ответить на запрос Workflow",
    description:
      "Отправляет ответ на шаг ctx.ask / ctx.confirm в запуске workflow. Аргументы: { runId, value }.",
    run: async (args: unknown) => {
      const { runId, value } = (args ?? {}) as { runId?: string; value?: string };
      if (!runId) throw new Error("Укажите runId");
      const run = await answerWorkflowRun(runId, value ?? "");
      await handlers.refresh();
      return run;
    },
  });

  scope.registerCommand({
    id: "ide.workflow.fork",
    title: "Форкнуть встроенный Workflow",
    description:
      "Создаёт редактируемую копию встроенного workflow. Аргументы: { sourceId, target?: 'user' | 'project', fileName?, newId? }.",
    run: async (args: unknown) => {
      const payload = (args ?? {}) as {
        sourceId?: string;
        target?: "user" | "project";
        fileName?: string;
        newId?: string;
      };
      if (!payload.sourceId) throw new Error("Укажите sourceId");
      const result = await forkWorkflowScript({
        sourceId: payload.sourceId,
        target: payload.target ?? "project",
        projectId: handlers.projectId(),
        fileName: payload.fileName,
        newId: payload.newId,
      });
      await handlers.refresh();
      return result;
    },
  });

  scope.registerCommand({
    id: "ide.workflow.slot.set",
    title: "Назначить Workflow в слот IDE",
    description:
      "Назначает workflow в системный слот (например git.commitMessage) или сбрасывает на встроенный. Аргументы: { slot, workflowId? }.",
    run: async (args: unknown) => {
      const { slot, workflowId } = (args ?? {}) as {
        slot?: WorkflowSlotId;
        workflowId?: string | null;
      };
      if (!slot) throw new Error("Укажите slot");
      const result = await setWorkflowSlot(slot, workflowId ?? null);
      await handlers.refresh();
      return result;
    },
  });
}
