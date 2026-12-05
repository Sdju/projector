import { singletonTab } from "../../workspace-api/index.ts";

/** Вкладка управления workflows, слотами IDE и графом запусков. */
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
        "Открывает вкладку Workflows: каталог встроенных, пользовательских и проектных скриптов, назначение слотов IDE (например, git.commitMessage) и живой граф выполнения шагов.",
    },
  },
);
