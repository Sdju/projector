import {
  createAgentPreset,
  readAgentPresets,
  removeAgentPreset,
  writeAgentPreset,
} from "../api.ts";
import { startWorkflowPreset } from "./workflow-launch.ts";
import { commandArgs } from "../../../common/utilities/commands.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";
import type {
  AgentPreset,
  AgentPresetBundle,
  AgentPresetDraft,
  AgentPresetSource,
  AgentPresetView,
} from "@ai-projector/core/modules/agent-preset/index.ts";

export interface StartPresets {
  presets: AgentPresetView[];
  projectTrusted: boolean;
  projectProblem?: string;
}

function viewsOf(bundle: AgentPresetBundle): AgentPresetView[] {
  const project = bundle.project?.trusted ? bundle.project.presets : [];
  const taken = new Set(project.map((preset) => preset.id));
  return [
    ...project.map((preset) => ({ ...preset, source: "project" as const })),
    ...bundle.presets
      .filter((preset) => !taken.has(preset.id))
      .map((preset) => ({ ...preset, source: "global" as const })),
  ];
}

/** What the empty chat screen offers: global presets plus the project's trusted ones. */
export async function loadStartPresets(projectId?: string): Promise<StartPresets> {
  const bundle = await readAgentPresets(projectId);
  return {
    presets: viewsOf(bundle),
    projectTrusted: bundle.project?.trusted === true,
    ...(bundle.project?.problem ? { projectProblem: bundle.project.problem } : {}),
  };
}

function findPreset(
  bundle: AgentPresetBundle,
  id: string,
  source?: AgentPresetSource,
): { preset: AgentPreset; source: AgentPresetSource } | undefined {
  if (source !== "global") {
    const preset = bundle.project?.presets.find((item) => item.id === id);
    if (preset) return { preset, source: "project" };
    if (source === "project") return undefined;
  }
  const preset = bundle.presets.find((item) => item.id === id);
  return preset ? { preset, source: "global" } : undefined;
}

function sourceArg(value: unknown): AgentPresetSource | undefined {
  if (value === undefined) return undefined;
  if (value === "global" || value === "project") return value;
  throw new Error("scope: global или project");
}

function workflowInputArg(
  value: unknown,
  known?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (value === undefined) return known;
  if (value === null || value === "") return undefined;
  if (typeof value === "string") {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("workflowInput: должен быть JSON-объектом");
    }
    return parsed as Record<string, unknown>;
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new Error("workflowInput: должен быть JSON-объектом");
}

function draftArgs(args: Record<string, unknown>, known?: AgentPreset): AgentPresetDraft {
  const title = typeof args.title === "string" ? args.title : known?.title;
  if (!title?.trim()) throw new Error("title: название пресета");
  const prompt = typeof args.prompt === "string" ? args.prompt : (known?.prompt ?? "");
  const form = typeof args.form === "string" ? args.form : (known?.form ?? "");
  const workflowId =
    typeof args.workflowId === "string" ? args.workflowId.trim() : (known?.workflowId ?? "");
  const workflowInput = workflowId
    ? workflowInputArg(args.workflowInput, known?.workflowInput)
    : undefined;
  const canvasTitle = workflowId
    ? typeof args.canvasTitle === "string"
      ? args.canvasTitle.trim()
      : (known?.canvasTitle ?? "")
    : "";
  const canvasId = workflowId
    ? typeof args.canvasId === "string"
      ? args.canvasId.trim()
      : (known?.canvasId ?? "")
    : "";
  const canvasBlockId = workflowId
    ? typeof args.canvasBlockId === "string"
      ? args.canvasBlockId.trim()
      : (known?.canvasBlockId ?? "")
    : "";
  if (!prompt.trim() && !form.trim() && !workflowId) {
    throw new Error("prompt, form или workflowId: укажите запрос, форму или workflow");
  }
  return {
    title,
    prompt,
    ...(typeof args.description === "string"
      ? { description: args.description }
      : known?.description
        ? { description: known.description }
        : {}),
    ...(form.trim() ? { form } : {}),
    ...(workflowId ? { workflowId } : {}),
    ...(workflowInput && Object.keys(workflowInput).length ? { workflowInput } : {}),
    ...(canvasTitle ? { canvasTitle } : {}),
    ...(canvasId ? { canvasId } : {}),
    ...(canvasBlockId ? { canvasBlockId } : {}),
  };
}

/** Commands for the agent: it can list presets and add the text or form a user just approved. */
export function registerPresetCommands(register: RegisterCommand, projectId: string): void {
  register(
    "ide.agent.presets.list",
    "Пресеты для старта агента",
    async () => {
      const bundle = await readAgentPresets(projectId);
      return {
        file: bundle.file,
        presets: viewsOf(bundle).map((preset) => ({
          ...preset,
          opensForm: !!preset.form,
        })),
        project: bundle.project
          ? {
              file: bundle.project.file,
              exists: bundle.project.exists,
              trusted: bundle.project.trusted,
              problem: bundle.project.problem,
              presets: bundle.project.presets.map((preset) => ({
                ...preset,
                opensForm: !!preset.form,
              })),
            }
          : null,
      };
    },
    () => true,
    undefined,
    {
      description:
        "Возвращает пресеты: глобальные и пресеты проекта. У каждого есть id, title, prompt, необязательные description, form и workflowId. Пресет агента показывается на пустом чате; пресет workflow — в меню «Новая сессия» и в панели Workflows. Пресеты проекта видны только при trusted: true.",
    },
  );
  register(
    "ide.agent.preset.create",
    "Создать пресет для старта агента",
    async (value) => {
      const args = commandArgs(value);
      const source = sourceArg(args.scope) ?? "global";
      const preset = draftArgs(args);
      const before = await readAgentPresets(projectId);
      const bundle =
        source === "project"
          ? await createAgentPreset(preset, projectId)
          : await createAgentPreset(preset);
      const pool = source === "project" ? (bundle.project?.presets ?? []) : bundle.presets;
      const known = new Set(
        (source === "project" ? (before.project?.presets ?? []) : before.presets).map(
          (item) => item.id,
        ),
      );
      const created = pool.find((item) => !known.has(item.id));
      return {
        source,
        preset: created ?? null,
        projectTrusted: bundle.project?.trusted,
      };
    },
    () => true,
    undefined,
    {
      description:
        "Создаёт пресет. Без workflowId это стартовый чип пустого чата. С workflowId — запуск workflow из меню «Новая сессия» и панели Workflows, без выбора агента. scope: global (по умолчанию) или project. form — Vue-разметка; значения уходят агенту или в input workflow.",
      arguments: {
        title: "название пресета (до 80 символов)",
        prompt:
          "текст запроса агенту или input.prompt для workflow (необязательно при form/workflowId)",
        description: "пояснение под названием (необязательно)",
        form: "Vue-разметка формы для заполнения перед отправкой (необязательно)",
        workflowId: "id workflow-исполнителя (если задан, пресет запускает workflow вместо агента)",
        workflowInput: "базовый JSON-объект input для workflow (необязательно)",
        canvasTitle: "название Canvas: найти или создать в проекте и наблюдать запуск там",
        canvasId: "UUID существующего Canvas; имеет приоритет над canvasTitle",
        canvasBlockId: "id блока workflow на Canvas (по умолчанию первый подходящий или run)",
        scope: "global (личный, во всех проектах) или project (файл проекта)",
      },
    },
  );
  register(
    "ide.agent.preset.save",
    "Изменить пресет для старта агента",
    async (value) => {
      const args = commandArgs(value);
      const id = typeof args.preset === "string" ? args.preset : "";
      if (!id) throw new Error("preset: id пресета");
      const before = await readAgentPresets(projectId);
      const known = findPreset(before, id, sourceArg(args.scope));
      if (!known) throw new Error(`Неизвестный пресет: ${id}`);
      return writeAgentPreset(
        id,
        draftArgs(args, known.preset),
        known.source === "project" ? projectId : undefined,
      );
    },
    () => true,
    undefined,
    {
      description:
        "Меняет название, описание, текст, форму или workflow-исполнитель пресета. preset — id из ide.agent.presets.list; scope: global или project необязателен. Пустая строка workflowId возвращает пресет к агенту.",
      arguments: {
        preset: "id пресета",
        title: "новое название",
        prompt: "новый текст запроса",
        description: "новое описание",
        form: "новая Vue-разметка формы; пустая строка убирает форму",
        workflowId: "id workflow-исполнителя; пустая строка возвращает к агенту",
        workflowInput: "базовый JSON-объект input для workflow; null или пустая строка очищает",
        canvasTitle: "название Canvas; пустая строка убирает привязку по названию",
        canvasId: "UUID Canvas; пустая строка убирает точную привязку",
        canvasBlockId: "id блока workflow; пустая строка — автовыбор",
        scope: "global или project (необязательно)",
      },
    },
  );
  register(
    "ide.agent.preset.delete",
    "Удалить пресет для старта агента",
    async (value) => {
      const args = commandArgs(value);
      const id = typeof args.preset === "string" ? args.preset : "";
      if (!id) throw new Error("preset: id пресета");
      const before = await readAgentPresets(projectId);
      const known = findPreset(before, id, sourceArg(args.scope));
      if (!known) throw new Error(`Неизвестный пресет: ${id}`);
      return removeAgentPreset(id, known.source === "project" ? projectId : undefined);
    },
    () => true,
    undefined,
    {
      description:
        "Удаляет пресет из личных или из файла проекта. Уже открытые чаты и запуски workflow не меняются.",
      arguments: {
        preset: "id пресета",
        scope: "global или project (необязательно)",
      },
    },
  );
  register(
    "ide.agent.preset.run",
    "Запустить пресет workflow",
    async (value) => {
      const args = commandArgs(value);
      const id = typeof args.preset === "string" ? args.preset : "";
      if (!id) throw new Error("preset: id пресета");
      const bundle = await readAgentPresets(projectId);
      const known = findPreset(bundle, id, sourceArg(args.scope));
      if (!known) throw new Error(`Неизвестный пресет: ${id}`);
      if (known.source === "project" && !bundle.project?.trusted) {
        throw new Error("Пресеты проекта не доверены");
      }
      if (!known.preset.workflowId) {
        throw new Error(
          "Этот пресет запускает агента — откройте чат и нажмите чип на пустом экране.",
        );
      }
      return startWorkflowPreset({ ...known.preset, source: known.source }, projectId, args.input);
    },
    () => true,
    undefined,
    {
      description:
        "Запускает пресет с workflowId без открытия чата. Если заданы canvasTitle или canvasId, run привязывается к Canvas. Аргументы: { preset, input?, scope? }.",
      arguments: {
        preset: "id пресета из ide.agent.presets.list",
        input: "дополнительные поля input workflow (необязательно)",
        scope: "global или project (необязательно)",
      },
    },
  );
}
