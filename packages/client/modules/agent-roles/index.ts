export { default as AgentRoleSettings } from "./ui/AgentRoleSettings.vue";
export { default as AgentProjectRoles } from "./ui/AgentProjectRoles.vue";
export { default as RoleAvatar } from "./ui/RoleAvatar.vue";
export { default as AgentRoleProfileTab } from "./ui/AgentRoleProfileTab.vue";
export { default as AgentRolePromptTab } from "./ui/AgentRolePromptTab.vue";
export { default as AgentRoleAgentTab } from "./ui/AgentRoleAgentTab.vue";
export { default as AgentRoleResourcesTab } from "./ui/AgentRoleResourcesTab.vue";
export { default as AgentTargetSelect } from "./ui/AgentTargetSelect.vue";
export {
  decodeAgentTarget,
  encodeAgentTarget,
  sameAgentTarget,
  serviceRoleTarget,
  type AgentTargetOption,
  type AgentTargetValue,
} from "./model/target-select.ts";
export {
  adoptRoleDraft,
  createRoleDraft,
  isDraftDirty,
  payloadOfDraft,
  resourceSummaryOf,
  type RoleDraft,
} from "./model/role-draft.ts";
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
