export { default as AgentRoleSettings } from "./ui/AgentRoleSettings.vue";
export { default as AgentProjectRoles } from "./ui/AgentProjectRoles.vue";
export { default as RoleAvatar } from "./ui/RoleAvatar.vue";
export {
  agentRolesCatalog,
  applyAgentRoles,
  loadAgentRoles,
  loadChatRoles,
  reorderAgentChatRoles,
  roleControls,
  useAgentRoleSettings,
  type ChatRoleListItem,
  type ChatRoleSource,
} from "./model/roles.ts";
export {
  listener,
  loadListener,
  loadRoleMediaModels,
  mediaModelOf,
  mediaOptionsFor,
  type RoleMediaOption,
} from "./model/role-media.ts";
export type { ListenerState } from "./api/roles.ts";
export {
  focusedRoleId,
  projectRoleOf,
  projectRoleSection,
  roleOf,
  roleSection,
} from "./model/nav.ts";
export {
  loadProjectRoleState,
  projectRolesOf,
  reorderProjectRoleState,
  useProjectRoleSettings,
} from "./model/project-roles.ts";
export {
  roleResources,
  type RoleMcpServer,
  type RoleResources,
  type RoleSkill,
} from "./model/resources.ts";
export type { AgentRoleSettings as AgentRoleSettingsData } from "./api/roles.ts";
export { createChatRole, removeChatRole, writeChatRole } from "./api/roles.ts";
