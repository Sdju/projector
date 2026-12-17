import type {
  BotRoutine,
  BotRoutineActivity,
  BotRoutineRun,
  BotWakeActivity,
  RoutineSchedule,
} from "@ai-projector/core/modules/agent-bot/index.ts";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Расписания недоступны");
  return data as T;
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
  return call(base(botId), { method: "POST", body: JSON.stringify(input) });
}

export function updateBotRoutine(
  botId: string,
  routineId: string,
  input: RoutineWriteInput,
): Promise<{ routine: BotRoutine; routines: BotRoutine[] }> {
  return call(`${base(botId)}/${encodeURIComponent(routineId)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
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
    body: JSON.stringify(requestId ? { requestId } : {}),
  });
}

export type BotActivity = BotRoutineActivity | BotWakeActivity;

export async function readBotActivity(botId: string, limit = 30): Promise<BotActivity[]> {
  const data = await call<{ activity: BotActivity[] }>(
    `/api/agent/bots/${encodeURIComponent(botId)}/activity?limit=${limit}`,
  );
  return data.activity;
}
