import { join } from "node:path";
import {
  renderRoleTemplate,
  type AgentRoleSnapshot,
  type AgentRoleTemplateValues,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { listSkills } from "../agent-skills/index.ts";
import { botMemorySection } from "../agent-bots/index.ts";

/** The role as the prompt names it; `{role}` in a template expands to this line. */
export function roleTemplateTitle(role?: Pick<AgentRoleSnapshot, "name">): string {
  return `Роль «${role?.name ?? "Projector"}»`;
}

/** The role's own instructions, framed for any backend; empty when the role has none. */
export function rolePromptText(
  role?: Pick<AgentRoleSnapshot, "name" | "prompt" | "template">,
  values?: AgentRoleTemplateValues,
): string {
  const prompt = role?.prompt?.trim();
  if (!prompt) return "";
  // A template role builds the prompt itself: no frame, no automatic sections around it.
  if (role?.template) return renderRoleTemplate(prompt, values ?? {});
  return `${roleTemplateTitle(role)}: дополнительные инструкции, которым следуй в этом чате.\n\n${prompt}`;
}

/** The selected skills as a readable list for an external agent. */
async function roleSkillsText(
  role: Pick<AgentRoleSnapshot, "skills">,
  cwd?: string,
): Promise<string> {
  if (role.skills === undefined) return "";
  if (!role.skills.length) return "Навыки в этой роли отключены.";
  const available = await listSkills(cwd);
  const found: string[] = [];
  const missing: string[] = [];
  for (const name of role.skills) {
    const entry =
      available.find((item) => item.kind === "skill" && item.name === name) ??
      available.find((item) => item.kind === "command" && item.name === name);
    const file = entry?.file ?? (entry?.directory ? join(entry.directory, "SKILL.md") : undefined);
    if (file) found.push(`- ${name}: ${file}`);
    else missing.push(name);
  }
  return [
    found.length
      ? `Навыки роли (прочитай файл, когда он подходит задаче):\n${found.join("\n")}`
      : "",
    missing.length ? `Навыки роли не найдены: ${missing.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Context an external agent gets before its first message: the role prompt and the selected
 * skills with readable paths. The agent opens a skill only when the task needs it. A templated
 * role inserts what the backend knows here; `{system}`, `{features}` and `{widgets}` stay empty
 * because an external agent receives its own prompt and abilities outside this text.
 */
export async function roleContext(
  role: AgentRoleSnapshot | undefined,
  cwd?: string,
  extra?: AgentRoleTemplateValues,
): Promise<string> {
  if (!role) return "";
  const skills = await roleSkillsText(role, cwd);
  const memory = (await botMemorySection(role.botId)).trim();
  if (role.template && role.prompt?.trim()) {
    return rolePromptText(role, {
      system: "",
      features: "",
      widgets: "",
      project: cwd ? `Текущий проект: ${cwd}` : "",
      memory,
      mcp: "",
      summary: "",
      skills,
      role: roleTemplateTitle(role),
      ...extra,
    }).trim();
  }
  const parts: string[] = [rolePromptText(role)].filter(Boolean);
  if (memory) parts.push(memory);
  if (role.skills !== undefined) parts.push(skills);
  return parts.filter(Boolean).join("\n\n");
}

/** Keeps only the servers a role names; an omitted list keeps every configured server. */
export function selectedNames<T extends { name: string }>(
  items: readonly T[],
  names?: readonly string[],
): T[] {
  if (names === undefined) return [...items];
  const wanted = new Set(names);
  return items.filter((item) => wanted.has(item.name));
}
