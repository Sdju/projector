import type {
  BotRoutine,
  BotRoutineActivity,
  BotRoutineRun,
  BotWakeActivity,
  RoutineSchedule,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { requestJson, type RequestJsonOptions } from "../../../common/utilities/request-json.ts";

function call<T>(url: string, options?: RequestJsonOptions): Promise<T> {
  return requestJson<T>(url, { fallbackError: "Расписания недоступны", ...options });
}

const base = (botId: string) => `/api/agent/bots/${encodeURIComponent(botId)}/routines`;

export interface RoutineWriteInput {
  name?: string;
  prompt?: string;
  schedule?: RoutineSchedule;
  enabled?: boolean;
}

export async function readBotRoutines(botId: string): Promise<BotRoutine[]> {
  return (await call<{ routines: BotRoutine[] }>(base(botId))).routines;
}

export function createBotRoutine(
  botId: string,
  input: RoutineWriteInput,
): Promise<{ routine: BotRoutine; routines: BotRoutine[] }> {
  return call(base(botId), { method: "POST", json: input });
}

export function updateBotRoutine(
  botId: string,
  routineId: string,
  input: RoutineWriteInput,
): Promise<{ routine: BotRoutine; routines: BotRoutine[] }> {
  return call(`${base(botId)}/${encodeURIComponent(routineId)}`, { method: "PUT", json: input });
}

export function deleteBotRoutine(
  botId: string,
  routineId: string,
): Promise<{ routines: BotRoutine[] }> {
  return call(`${base(botId)}/${encodeURIComponent(routineId)}`, { method: "DELETE" });
}

export function pauseBotRoutine(
  botId: string,
  routineId: string,
): Promise<{ routine: BotRoutine; routines: BotRoutine[] }> {
  return call(`${base(botId)}/${encodeURIComponent(routineId)}/pause`, { method: "POST" });
}

export function resumeBotRoutine(
  botId: string,
  routineId: string,
): Promise<{ routine: BotRoutine; routines: BotRoutine[] }> {
  return call(`${base(botId)}/${encodeURIComponent(routineId)}/resume`, { method: "POST" });
}

export function runBotRoutine(
  botId: string,
  routineId: string,
  requestId?: string,
): Promise<{ run: BotRoutineRun; routines: BotRoutine[] }> {
  return call(`${base(botId)}/${encodeURIComponent(routineId)}/run`, {
    method: "POST",
    json: requestId ? { requestId } : {},
  });
}

export type BotActivity = BotRoutineActivity | BotWakeActivity;

export async function readBotActivity(botId: string, limit = 30): Promise<BotActivity[]> {
  const data = await call<{ activity: BotActivity[] }>(
    `/api/agent/bots/${encodeURIComponent(botId)}/activity?limit=${limit}`,
  );
  return data.activity;
}
