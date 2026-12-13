import { os } from "@ai-projector/core/modules/os/index.ts";
import type {
  AgentUsage,
  AgentUsageWindow,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import { agentUsageProvider, type AgentUsageProvider } from "../agent/index.ts";
import { usageWindowsOf } from "../usage-analytics/index.ts";

const MAX_OUTPUT = 1_000_000;

interface Payload {
  [key: string]: unknown;
}

const asRecord = (value: unknown): Payload | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : null;

function unavailable(checkedAt: number, message: string): AgentUsage {
  return { status: "unavailable", windows: null, checkedAt, message };
}

function normalize(value: unknown, checkedAt: number): AgentUsage {
  const payload = asRecord(value);
  if (!payload) return unavailable(checkedAt, "Провайдер лимитов вернул не JSON-объект");
  const requested = payload.status === "unavailable";
  const windows =
    requested || (!payload.windows && !payload.weekly)
      ? new Map()
      : usageWindowsOf({ ...payload, status: "ready" });
  if (!windows.size)
    return {
      ...unavailable(checkedAt, "Лимиты недоступны"),
      ...(typeof payload.message === "string" && payload.message
        ? { message: payload.message }
        : {}),
    };
  const result: Record<string, AgentUsageWindow> = {};
  for (const [name, window] of windows)
    if (window)
      result[name] = {
        usedPercent: window.used,
        resetsAt: window.resetsAt,
        limited: window.limited,
      };
  return {
    status: "ready",
    windows: result,
    checkedAt:
      typeof payload.checkedAt === "number" && Number.isFinite(payload.checkedAt)
        ? payload.checkedAt
        : checkedAt,
    ...(typeof payload.message === "string" && payload.message ? { message: payload.message } : {}),
  };
}

async function runFunction(
  provider: Extract<AgentUsageProvider, { kind: "function" }>,
  checkedAt: number,
): Promise<AgentUsage> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      Promise.resolve().then(() => provider.read(checkedAt)),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Провайдер лимитов не ответил вовремя")),
          provider.timeoutMs ?? 10_000,
        );
      }),
    ]);
    return normalize(value, checkedAt);
  } catch (error) {
    return unavailable(
      checkedAt,
      error instanceof Error ? error.message : "Провайдер лимитов не ответил",
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function run(provider: AgentUsageProvider, checkedAt: number): Promise<AgentUsage> {
  if (provider.kind === "function") return runFunction(provider, checkedAt);
  return new Promise((resolve) => {
    let output = "";
    let error = "";
    let settled = false;
    const finish = (value: AgentUsage) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        /* The process is already gone. */
      }
      resolve(value);
    };
    const timer = setTimeout(
      () => finish(unavailable(checkedAt, "Провайдер лимитов не ответил вовремя")),
      provider.timeoutMs ?? 10_000,
    );
    let child: ReturnType<typeof os.tools.spawnProcess>;
    try {
      child = os.tools.spawnProcess({
        command: provider.command,
        args: provider.args ?? [],
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      });
    } catch (reason) {
      clearTimeout(timer);
      resolve(
        unavailable(checkedAt, reason instanceof Error ? reason.message : "Команда не запустилась"),
      );
      return;
    }
    child.stdout?.on("data", (chunk: Buffer | string) => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT)
        finish(unavailable(checkedAt, "Провайдер лимитов вернул слишком много"));
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      error = `${error}${chunk.toString()}`.slice(-10_000);
    });
    child.on("error", (reason) => finish(unavailable(checkedAt, reason.message)));
    child.on("close", (code) => {
      if (code !== 0) {
        finish(
          unavailable(checkedAt, error.trim() || `Провайдер лимитов завершился с кодом ${code}`),
        );
        return;
      }
      try {
        finish(normalize(JSON.parse(output) as unknown, checkedAt));
      } catch {
        finish(unavailable(checkedAt, "Провайдер лимитов вернул некорректный JSON"));
      }
    });
  });
}

/**
 * Runs the agent's own limits provider — a command or the trusted function — and normalizes the
 * answer. Freshness, timeouts between reads and sharing concurrent calls are the watch's job:
 * this function always asks the provider.
 */
export async function readAgentUsageLimits(id: string, now = Date.now()): Promise<AgentUsage> {
  const provider = agentUsageProvider(id);
  if (!provider) return unavailable(now, "Агент не сообщает лимиты");
  return run(provider, now);
}
