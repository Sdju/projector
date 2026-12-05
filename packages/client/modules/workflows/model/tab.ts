import { defineTab, singletonTab } from "../../workspace-api/index.ts";

/** Обзорная вкладка Workflows. */
export const workflowsTab = singletonTab(
  "workflows",
  "workflows:panel",
  "Workflows",
  "Автоматизации и графы запусков",
  {
    subtitle: "workflows",
    command: {
      id: "ide.workflows.open",
      title: "Открыть Workflows",
      description:
        "Открывает обзорную вкладку Workflows: каталог скриптов, привязки слотов IDE и живой граф запусков.",
    },
  },
);

/** Карточка конкретного workflow: описание, форма входных параметров и история его запусков. */
export const workflowDetailTab = defineTab<{ workflowId: string; title?: string }>({
  id: "workflow",
  key: ({ workflowId }) => `workflow:${workflowId}`,
  path: ({ title, workflowId }) => title || workflowId || "Workflow",
  title: ({ title, workflowId }) => title || workflowId || "Workflow",
  subtitle: "workflow",
  read: ({ workflowId, title }, content) => ({
    text: content,
    note: `Workflow: ${title || workflowId}`,
  }),
  command: {
    id: "ide.workflow.open",
    title: "Открыть карточку Workflow",
    description:
      "Открывает вкладку конкретного workflow с формой входных параметров (JSON), кнопкой запуска, форка и историей запусков.",
    arguments: {
      workflowId: "Идентификатор workflow (например builtin/commit-message)",
    },
    optional: {
      title: "Заголовок вкладки (необязательно)",
    },
  },
});

/** Живой монитор и граф конкретного запуска workflow. */
export const workflowRunTab = defineTab<{ runId: string; title?: string }>({
  id: "workflow-run",
  key: ({ runId }) => `workflow-run:${runId}`,
  path: ({ title, runId }) => title || `Запуск #${runId?.slice(0, 6) ?? ""}`,
  title: ({ title, runId }) => title || `Запуск workflow #${runId ?? ""}`,
  subtitle: "запуск workflow",
  read: ({ runId, title }, content) => ({
    text: content,
    note: `Запуск workflow ${title || runId}`,
  }),
  command: {
    id: "ide.workflow.run.open",
    title: "Открыть запуск Workflow",
    description:
      "Открывает вкладку конкретного запуска workflow с живым графом шагов, инспектором входов/выходов, ответом на ctx.ask и повтором с выбранного шага.",
    arguments: {
      runId: "Идентификатор запуска workflow",
    },
    optional: {
      title: "Заголовок вкладки (необязательно)",
    },
  },
});

/** Матрица системных слотов IDE (git.commitMessage, review.diff, agent.judge, pr.description). */
export const workflowSlotsTab = singletonTab(
  "workflow-slots",
  "workflows:slots",
  "Слоты Workflows",
  "Встраивание Workflows в процессы IDE",
  {
    subtitle: "слоты IDE",
    command: {
      id: "ide.workflows.slots.open",
      title: "Открыть слоты Workflows",
      description:
        "Открывает таблицу системных слотов IDE (генерация сообщения коммита, ревью diff, оценка риска, описание PR) и их привязок к workflow-скриптам.",
    },
  },
);

export const workflowTabTypes = [
  workflowsTab,
  workflowDetailTab,
  workflowRunTab,
  workflowSlotsTab,
] as const;
