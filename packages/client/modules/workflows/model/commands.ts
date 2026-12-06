import type { WorkflowSlotId } from "@ai-projector/core/modules/workflows/index.ts";
import { useId } from "vue";
import { useCommandScope } from "../../../common/utilities/commands.ts";
import {
  answerWorkflowRun,
  fetchWorkflowCatalog,
  fetchWorkflowRuns,
  forkWorkflowScript,
  setWorkflowSlot,
  startWorkflowRun,
  stopWorkflowRun,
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

  scope.registerCommand({
    id: "ide.workflow.stop",
    title: "Остановить запуск Workflow",
    description: "Останавливает выполняющийся запуск workflow. Аргументы: { runId }.",
    run: async (args: unknown) => {
      const { runId } = (args ?? {}) as { runId?: string };
      if (!runId) throw new Error("Укажите runId");
      const run = await stopWorkflowRun(runId);
      await handlers.refresh();
      return run;
    },
  });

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
