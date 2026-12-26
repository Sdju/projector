import type {
  WorkflowRunStatus,
  WorkflowSource,
  WorkflowStepKind,
  WorkflowStepRecord,
  WorkflowStepStatus,
} from "@ai-projector/core/modules/workflows/index.ts";

export const workflowKindPresentation: Record<
  WorkflowStepKind,
  { label: string; icon: string; description: string }
> = {
  step: {
    label: "JavaScript-шаг",
    icon: "code",
    description:
      "Выполняет код из workflow. Вход — options.input; у первой ноды без него показываются начальные значения запуска.",
  },
  llm: {
    label: "Запрос к модели",
    icon: "sparkles",
    description: "Отправляет модели роль и промпт, возвращает текст и статистику токенов.",
  },
  decision: {
    label: "Decision-модель",
    icon: "scale",
    description:
      "Оценивает набор типизированных вопросов (predicate/choice/score) с калиброванными вероятностями.",
  },
  agent: {
    label: "Задание агента",
    icon: "bot",
    description: "Запускает агента с задачей и ролью, затем собирает результат и изменения файлов.",
  },
  workflow: {
    label: "Дочерний workflow",
    icon: "waypoints",
    description:
      "Запускает другой workflow по ID или слоту IDE и возвращает его итоговый результат.",
  },
  parallel: {
    label: "Параллельные ветки",
    icon: "git-branch",
    description: "Запускает ветки одновременно и объединяет их результаты в один объект.",
  },
  loop: {
    label: "Цикл итераций",
    icon: "rotate-cw",
    description:
      "Повторяет шаги итерации (например, разработка ↔ ревью) до условия выхода или лимита maxIterations.",
  },
  ask: {
    label: "Вопрос пользователю",
    icon: "message-circle-question",
    description: "Приостанавливает запуск до ответа. Введённый ответ становится результатом шага.",
  },
  git: {
    label: "Операция Git",
    icon: "git-commit",
    description: "Выполняет операцию Git и возвращает её результат.",
  },
  shell: {
    label: "Команда shell",
    icon: "terminal",
    description: "Выполняет команду с аргументами и возвращает код выхода, stdout и stderr.",
  },
};

export function stepStatusLabel(status: WorkflowStepStatus): string {
  switch (status) {
    case "running":
      return "Выполняется";
    case "needs-user":
      return "Ждёт ответа";
    case "done":
      return "Завершена";
    case "error":
      return "Ошибка";
    case "skipped":
      return "Пропущена";
  }
}

export function stepStatusHint(step: WorkflowStepRecord): string {
  if (step.cached)
    return "Нода не выполнялась повторно: результат восстановлен из прошлого запуска.";
  switch (step.status) {
    case "running":
      return "Нода выполняется прямо сейчас. Результат появится после завершения.";
    case "needs-user":
      return "Выполнение приостановлено: ноде нужен ответ пользователя, чтобы продолжить.";
    case "done":
      return "Нода успешно завершила работу.";
    case "error":
      return "Выполнение ноды завершилось с ошибкой.";
    case "skipped":
      return "Нода была пропущена и не формировала результат.";
  }
}

export function isWorkflowEntryStep(
  step: Pick<WorkflowStepRecord, "parentId" | "dependsOn">,
): boolean {
  return !step.parentId && !(step.dependsOn && step.dependsOn.length > 0);
}

export type StepInputView =
  | { source: "step" | "run"; value: unknown; title: string; description: string }
  | { source: "missing"; hint: string };

/** Вход ноды: явный options.input, иначе у первичной ноды — вход всего запуска. */
export function stepInputView(step: WorkflowStepRecord, runInput: unknown): StepInputView {
  if (step.input !== undefined) {
    return {
      source: "step",
      value: step.input,
      title: "Вход ноды",
      description: "Значение, зафиксированное при запуске через options.input.",
    };
  }
  if (isWorkflowEntryStep(step) && runInput !== undefined) {
    return {
      source: "run",
      value: runInput,
      title: "Начальный вход workflow",
      description: "Значения, с которыми стартовал workflow.",
    };
  }
  return { source: "missing", hint: missingInputHint(step) };
}

export function missingInputHint(step: WorkflowStepRecord): string {
  if (step.cached) return "Вход не записывается при восстановлении результата из кэша.";
  if (step.kind === "step") {
    return "Вход не зафиксирован. Шаг мог работать с данными из замыкания — передайте options.input в коде workflow, чтобы видеть их здесь.";
  }
  return "Для этой ноды входные данные не были зафиксированы.";
}

export function missingOutputHint(step: WorkflowStepRecord): string {
  switch (step.status) {
    case "running":
      return "Результат появится после завершения ноды.";
    case "needs-user":
      return "Сначала ответьте на вопрос выше — после этого выполнение продолжится.";
    case "error":
      return "Результат не сформирован из-за ошибки.";
    case "skipped":
      return "У пропущенной ноды нет результата.";
    case "done":
      return "Нода завершилась без возвращаемого значения (undefined).";
  }
}

export function sourceLabel(source: WorkflowSource): string {
  switch (source) {
    case "builtin":
      return "Встроенный";
    case "user":
      return "Пользовательский";
    case "project":
      return "Проектный";
  }
}

export function runStatusTone(status: WorkflowRunStatus): string {
  if (status === "done") return "success";
  if (status === "error" || status === "stopped") return "danger";
  if (status === "needs-user" || status === "paused") return "warning";
  if (status === "running" || status === "queued") return "active";
  return "neutral";
}

export function stepStatusTone(status: WorkflowStepStatus): string {
  if (status === "done") return "success";
  if (status === "error") return "danger";
  if (status === "needs-user") return "warning";
  if (status === "running") return "active";
  return "neutral";
}

export type WorkflowBadgeTone = "neutral" | "success" | "info" | "warning" | "danger";

/** Общие бейджи знают только пять тонов: активный статус показываем как info. */
export function workflowBadgeTone(tone: string): WorkflowBadgeTone {
  if (tone === "active") return "info";
  if (tone === "success" || tone === "warning" || tone === "danger") return tone;
  return "neutral";
}

export function formatWorkflowDuration(startedAt?: number, endedAt?: number): string {
  if (!startedAt) return "—";
  const ms = Math.max(0, (endedAt ?? Date.now()) - startedAt);
  if (ms < 1000) return `${ms} мс`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} с`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  if (minutes < 60) return `${minutes} мин ${seconds} с`;
  return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}

export function formatWorkflowTime(at?: number): string {
  if (!at) return "—";
  return new Intl.DateTimeFormat("ru", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

export function formatWorkflowTokens(value?: number): string {
  if (!value) return "0";
  return new Intl.NumberFormat("ru", { notation: value >= 10_000 ? "compact" : "standard" }).format(
    value,
  );
}

export function workflowValueSummary(value: unknown): string {
  if (Array.isArray(value)) return `Массив · ${value.length}`;
  if (value === null) return "null";
  if (typeof value === "object") return `Объект · ${Object.keys(value).length}`;
  if (typeof value === "string") return value ? "Текст" : "Пустая строка";
  if (typeof value === "number") return "Число";
  if (typeof value === "boolean") return "Логическое значение";
  if (value === undefined) return "undefined";
  return typeof value;
}

export function formatWorkflowJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function isWorkflowRunLive(status: WorkflowRunStatus): boolean {
  return (
    status === "queued" || status === "running" || status === "needs-user" || status === "paused"
  );
}

/** Step to re-run so a blocked pipeline does not start from the first node. */
export function lastResumeStep(run: {
  status: WorkflowRunStatus;
  steps: WorkflowStepRecord[];
}): WorkflowStepRecord | undefined {
  if (!run.steps.length) return undefined;
  const latest = (status: WorkflowStepStatus) =>
    [...run.steps].reverse().find((step) => step.status === status);
  const failed = latest("error");
  if (failed) return failed;
  if (run.status === "stopped") {
    return latest("running") ?? latest("needs-user") ?? run.steps.at(-1);
  }
  if (run.status === "running" || run.status === "queued") {
    return latest("running") ?? run.steps.at(-1);
  }
  return undefined;
}
