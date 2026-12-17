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

export const BOT_ID = /^bot-[a-f0-9]{12}$/;
export const BOT_LIMITS = { name: 80, projectId: 256, memory: 6_000 } as const;

export interface AgentBot {
  id: string;
  name: string;
  agent: string;
  projectId: string;
  homeChatId: string;
  role: AgentRoleSnapshot;
  /** No new automatic wakes (routines and job/item events) while paused; running work continues. */
  paused?: boolean;
  createdAt: number;
  updatedAt: number;
}

export function normalizeAgentBot(value: unknown): AgentBot | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id : "";
  const name = typeof row.name === "string" ? row.name.trim().slice(0, BOT_LIMITS.name) : "";
  const projectId = typeof row.projectId === "string" ? row.projectId.trim() : "";
  const agent = typeof row.agent === "string" ? row.agent.trim() : "";
  const homeChatId = typeof row.homeChatId === "string" ? row.homeChatId.trim() : "";
  const role = normalizeRoleSnapshot(row.role);
  if (
    !BOT_ID.test(id) ||
    !name ||
    !agent ||
    !projectId ||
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
    projectId,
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
