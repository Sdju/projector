import type { AgentRunOptions } from "../../agent/index.ts";
import { enabledFeatureText, featureText } from "../../agent-features/index.ts";
import { rolePromptText, roleTemplateTitle } from "../../agent-roles/index.ts";
import type { ProjectWidgetDefinition } from "@ai-projector/core/modules/widget-catalog/index.ts";
import {
  buildSystemPrompt,
  projectInstructions,
  summarySection,
  widgetCatalog,
} from "./modules/context/index.ts";
import { memorySection } from "./modules/memory/index.ts";
import {
  mcpSection,
  skillsSection,
  type McpConnection,
  type Skill,
} from "./modules/tools/index.ts";

/**
 * The Projector system prompt. A templated role replaces the assembled prompt and decides where
 * each section goes; a plain role keeps the usual prompt with its instructions appended.
 */
export async function projectorSystem(
  options: AgentRunOptions,
  context: {
    projectWidgets: ProjectWidgetDefinition[];
    skills: Skill[];
    mcp: McpConnection;
    summary: string;
  },
): Promise<string> {
  const [featuresText, widgetsFeature, project, memory] = await Promise.all([
    enabledFeatureText("projector", options.features),
    featureText("projector", "widgets", options.features),
    projectInstructions(options.cwd),
    memorySection(options.cwd, options.role?.botId),
  ]);
  const skillsText = skillsSection(context.skills);
  const summaryText = summarySection(context.summary);
  const projectWidgetsText = context.projectWidgets.length
    ? widgetCatalog.extraGuide(context.projectWidgets)
    : "";
  const universal = !!options.role?.botId && !options.projectId;
  const cwdLabel = universal ? "Рабочий каталог бота" : "Текущий проект";
  const projectSection = [options.cwd ? `${cwdLabel}: ${options.cwd}` : "", project.trim()]
    .filter(Boolean)
    .join("\n\n");
  const mcpText = mcpSection(context.mcp);
  const universalText = universal
    ? " Ты универсальный бот без своего проекта: доступные проекты возвращает ide.projects.list, задание в проекте запускает ide.agent.job.start с projectId."
    : "";
  const botText = options.serverCommands
    ? `\n\nЭто фоновое пробуждение постоянного бота. Веди обязательства через ide.agent.bot.item.*, одноразовые ожидания — через ide.agent.bot.wait.*, длинные задачи делегируй существующим заданиям ide.agent.job.start и проверяй итог через ide.agent.job.result и ide.agent.job.diff.${universalText} Внешние writes, merge, удаление и секреты без подтверждения пользователя не выполняй; в Home Chat верни краткий итог.`
    : universalText
      ? `\n\n${universalText.trim()}`
      : "";
  if (!options.role?.template || !options.role.prompt?.trim())
    return (
      buildSystemPrompt([featuresText, projectWidgetsText].filter(Boolean).join("\n\n")) +
      (options.cwd ? `\n${projectSection}` : "") +
      memory +
      mcpText +
      skillsText +
      summaryText +
      rolePromptText(options.role) +
      botText
    );
  return rolePromptText(options.role, {
    system: buildSystemPrompt(""),
    features: [featuresText, projectWidgetsText].filter(Boolean).join("\n\n"),
    widgets: [widgetsFeature, projectWidgetsText].filter(Boolean).join("\n\n"),
    project: projectSection,
    memory: memory.trim(),
    skills: skillsText.trim(),
    mcp: mcpText.trim(),
    role: roleTemplateTitle(options.role),
    summary: summaryText.trim(),
  }).trim();
}
