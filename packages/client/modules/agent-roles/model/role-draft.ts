import type {
  AgentRole,
  AgentRoleAvatar,
  AgentRoleSelection,
  AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { RoleControl } from "./roles.ts";
import type { RoleMcpServer, RoleResources, RoleSkill } from "./resources.ts";

export type ResourceMode = "all" | "some" | "none";

export interface RoleDraft {
  name: string;
  displayName: string;
  avatar: AgentRoleAvatar | undefined;
  description: string;
  agent: string;
  routerId: string;
  selection: AgentRoleSelection;
  prompt: string;
  template: boolean;
  skillsMode: ResourceMode;
  skills: string[];
  mcpMode: ResourceMode;
  mcp: string[];
}

export function createRoleDraft(): RoleDraft {
  return {
    name: "",
    displayName: "",
    avatar: undefined,
    description: "",
    agent: "projector",
    routerId: "",
    selection: {},
    prompt: "",
    template: false,
    skillsMode: "all",
    skills: [],
    mcpMode: "all",
    mcp: [],
  };
}

function modeOf(names: string[] | undefined): ResourceMode {
  if (names === undefined) return "all";
  return names.length ? "some" : "none";
}

export function adoptRoleDraft(draft: RoleDraft, role: AgentRoleView): void {
  draft.name = role.name;
  draft.displayName = role.displayName ?? "";
  draft.avatar = role.avatar ? { ...role.avatar } : undefined;
  draft.description = role.description ?? "";
  draft.agent = role.agent;
  draft.routerId = role.routerId ?? "";
  draft.selection = { ...role.selection };
  draft.prompt = role.prompt ?? "";
  draft.template = role.template === true;
  draft.skillsMode = modeOf(role.skills);
  draft.skills = [...(role.skills ?? [])];
  draft.mcpMode = modeOf(role.mcp);
  draft.mcp = [...(role.mcp ?? [])];
}

function resourceValue(mode: ResourceMode, names: string[]): string[] | undefined {
  if (mode === "all") return undefined;
  if (mode === "none") return [];
  return [...names];
}

export function payloadOfDraft(draft: RoleDraft): Partial<AgentRole> {
  const skills = resourceValue(draft.skillsMode, draft.skills);
  const mcp = resourceValue(draft.mcpMode, draft.mcp);
  return {
    name: draft.name.trim(),
    ...(draft.displayName.trim() ? { displayName: draft.displayName.trim() } : {}),
    ...(draft.avatar ? { avatar: { ...draft.avatar } } : {}),
    description: draft.description.trim(),
    agent: draft.agent,
    ...(draft.routerId ? { routerId: draft.routerId } : {}),
    selection: { ...draft.selection },
    prompt: draft.prompt.trim(),
    ...(draft.template ? { template: true } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(mcp !== undefined ? { mcp } : {}),
  };
}

function sameAvatar(a: AgentRoleAvatar | undefined, b: AgentRoleAvatar | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind || a.value !== b.value) return false;
  if (a.kind === "image" || b.kind === "image") return true;
  return (a.color ?? "neutral") === (b.color ?? "neutral");
}

function sameStringList(a: string[] | undefined, b: string[] | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}

function sameSelection(a: AgentRoleSelection, b: AgentRoleSelection): boolean {
  const aKeys = Object.keys(a).filter((key) => a[key]);
  const bKeys = Object.keys(b).filter((key) => b[key]);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

export function isDraftDirty(draft: RoleDraft, role: AgentRoleView): boolean {
  const skills = resourceValue(draft.skillsMode, draft.skills);
  const mcp = resourceValue(draft.mcpMode, draft.mcp);
  return (
    draft.name.trim() !== role.name ||
    draft.displayName.trim() !== (role.displayName ?? "") ||
    !sameAvatar(draft.avatar, role.avatar) ||
    draft.description.trim() !== (role.description ?? "") ||
    draft.agent !== role.agent ||
    draft.routerId !== (role.routerId ?? "") ||
    !sameSelection(draft.selection, role.selection) ||
    draft.prompt.trim() !== (role.prompt ?? "") ||
    draft.template !== (role.template === true) ||
    !sameStringList(skills, role.skills) ||
    !sameStringList(mcp, role.mcp)
  );
}

export function resourceSummaryOf(draft: RoleDraft): string {
  const parts: string[] = [];
  if (draft.skillsMode === "some") parts.push(`${draft.skills.length} нав.`);
  else if (draft.skillsMode === "none") parts.push("без нав.");
  if (draft.mcpMode === "some") parts.push(`${draft.mcp.length} MCP`);
  else if (draft.mcpMode === "none") parts.push("без MCP");
  return parts.join(" · ");
}

export function controlValueOf(draft: RoleDraft, control: RoleControl): string {
  return draft.selection[control.id] ?? "";
}

/** A saved value may have disappeared from the agent's current options; keep it visible. */
export function optionsForControl(draft: RoleDraft, control: RoleControl) {
  const value = controlValueOf(draft, control);
  if (!value || control.options.some((option) => option.value === value)) return control.options;
  return [...control.options, { value, name: `${value} — недоступно` }];
}

/** A selected name may no longer exist; keep it visible so saving does not silently drop it. */
export function skillChoicesOf(
  resources: RoleResources,
  draft: RoleDraft,
  filter: string,
): RoleSkill[] {
  const known = new Set(resources.skills.map((skill) => skill.name));
  const all = [
    ...resources.skills,
    ...draft.skills
      .filter((name) => !known.has(name))
      .map((name) => ({
        name,
        description: "недоступен в этом проекте",
        kind: "skill" as const,
        source: "user" as const,
      })),
  ];
  const q = filter.trim().toLocaleLowerCase();
  return q
    ? all.filter(
        (item) =>
          item.name.toLocaleLowerCase().includes(q) ||
          item.description.toLocaleLowerCase().includes(q),
      )
    : all;
}

export function mcpChoicesOf(
  resources: RoleResources,
  draft: RoleDraft,
  filter: string,
): RoleMcpServer[] {
  const known = new Set(resources.mcp.map((server) => server.name));
  const all = [
    ...resources.mcp,
    ...draft.mcp
      .filter((name) => !known.has(name))
      .map((name) => ({
        name,
        source: "user" as const,
        kind: "stdio" as const,
      })),
  ];
  const q = filter.trim().toLocaleLowerCase();
  return q ? all.filter((item) => item.name.toLocaleLowerCase().includes(q)) : all;
}
