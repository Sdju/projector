import { normalizeRoleSnapshot, type AgentRoleSnapshot } from "../agent-role/index.ts";

export {
  ROUTINE_ID,
  ROUTINE_LIMITS,
  manualRunKey,
  nextScheduledRunAt,
  normalizeRoutineName,
  normalizeRoutinePrompt,
  normalizeRoutineSchedule,
  parseTimeOfDay,
  scheduledRunKey,
  type BotRoutine,
  type BotRoutineActivity,
  type BotRoutineRun,
  type RoutineLastStatus,
  type RoutineRunStatus,
  type RoutineSchedule,
} from "./routine.ts";
export {
  BOT_ITEM_ID,
  BOT_ITEM_LIMITS,
  BOT_ITEM_STATUSES,
  botItemStatusLabel,
  normalizeBotItemComment,
  normalizeBotItemComments,
  normalizeBotItemDoneMeans,
  normalizeBotItemLinks,
  normalizeBotItemQuestionText,
  normalizeBotItemQuestions,
  normalizeBotItemStatus,
  normalizeBotItemTitle,
  type BotItem,
  type BotItemComment,
  type BotItemLink,
  type BotItemQuestion,
  type BotItemQuestionOption,
  type BotItemStatus,
} from "./item.ts";
export {
  BOT_WAIT_ID,
  BOT_WAIT_KINDS,
  BOT_WAIT_LIMITS,
  BOT_WAIT_STATUSES,
  isBotWaitStatus,
  normalizeBotWaitKind,
  normalizeBotWaitPrompt,
  type BotWait,
  type BotWaitKind,
  type BotWaitStatus,
  type BotWakeActivity,
} from "./wait.ts";
export {
  BOT_GROUP_ID,
  BOT_GROUP_LIMITS,
  buildBotGroupContext,
  groupAllowsProject,
  isBotGroupTurnActive,
  normalizeBotGroupName,
  normalizeBotGroupReplyMode,
  parseBotGroupMentions,
  previewBotGroupDraftAudience,
  resolveBotGroupAudience,
  type BotGroup,
  type BotGroupAudienceResult,
  type BotGroupAuthor,
  type BotGroupMember,
  type BotGroupMention,
  type BotGroupMessage,
  type BotGroupPart,
  type BotGroupReplyMode,
  type BotGroupTool,
  type BotGroupTurn,
  type BotGroupTurnStatus,
} from "./group.ts";

export const BOT_ID = /^bot-[a-f0-9]{12}$/;
export const BOT_LIMITS = {
  name: 80,
  projectId: 256,
  allowedProjects: 100,
  memory: 6_000,
} as const;

export interface AgentBot {
  id: string;
  name: string;
  agent: string;
  /** Optional primary project; omitted for universal (project-independent) bots. */
  projectId?: string;
  /** Optional allowlist of project ids for a universal bot; omitted means all projects. */
  allowedProjects?: string[];
  homeChatId: string;
  role: AgentRoleSnapshot;
  /** No new automatic wakes (routines and job/item events) while paused; running work continues. */
  paused?: boolean;
  createdAt: number;
  updatedAt: number;
}

export function isGlobalBot(bot: Pick<AgentBot, "projectId">): boolean {
  return !bot.projectId;
}

export function botAllowsProject(
  bot: Pick<AgentBot, "projectId" | "allowedProjects">,
  projectId: string | undefined,
): boolean {
  if (bot.projectId) return Boolean(projectId) && bot.projectId === projectId;
  if (!projectId) return true;
  if (!bot.allowedProjects) return true;
  return bot.allowedProjects.includes(projectId);
}

export function normalizeAllowedProjects(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean || clean.length > BOT_LIMITS.projectId || seen.has(clean)) continue;
    seen.add(clean);
    list.push(clean);
    if (list.length >= BOT_LIMITS.allowedProjects) break;
  }
  return list;
}

export function normalizeAgentBot(value: unknown): AgentBot | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id : "";
  const name = typeof row.name === "string" ? row.name.trim().slice(0, BOT_LIMITS.name) : "";
  const projectId = typeof row.projectId === "string" ? row.projectId.trim() : "";
  const allowedProjects = !projectId ? normalizeAllowedProjects(row.allowedProjects) : undefined;
  const agent = typeof row.agent === "string" ? row.agent.trim() : "";
  const homeChatId = typeof row.homeChatId === "string" ? row.homeChatId.trim() : "";
  const role = normalizeRoleSnapshot(row.role);
  if (
    !BOT_ID.test(id) ||
    !name ||
    !agent ||
    projectId.length > BOT_LIMITS.projectId ||
    !homeChatId ||
    homeChatId.length > 100 ||
    !role ||
    role.botId !== id ||
    typeof row.createdAt !== "number" ||
    !Number.isFinite(row.createdAt) ||
    typeof row.updatedAt !== "number" ||
    !Number.isFinite(row.updatedAt)
  )
    return undefined;
  return {
    id,
    name,
    agent,
    ...(projectId ? { projectId } : {}),
    ...(allowedProjects ? { allowedProjects } : {}),
    homeChatId,
    role,
    ...(row.paused === true ? { paused: true } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function normalizeBotName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim().replace(/\s+/g, " ").slice(0, BOT_LIMITS.name);
  return name || undefined;
}
