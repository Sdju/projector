export type AgentGuardOnError = "pass" | "deny";

export type AgentGuardVerdict =
  | { decision: "pass" }
  | { decision: "deny"; reason: string }
  | { decision: "ask"; reason?: string };

export interface AgentGuardCall {
  agent: string;
  tool: string;
  input: unknown;
  cwd?: string;
  projectId?: string;
  signal?: AbortSignal;
}

export interface AgentGuardRegistration {
  id: string;
  /** Higher priority runs first; ties break by plugin name then id. Default 0. */
  priority?: number;
  /** Optional tool name matcher (exact string or RegExp). */
  matcher?: string | RegExp;
  /** Behavior when the guard throws or times out: `pass` (default) or `deny` (fail-closed). */
  onError?: AgentGuardOnError;
  /** Guard timeout in ms (clamped to 100..10_000, default 3_000). */
  timeoutMs?: number;
  /**
   * Monotonic guards run after regular guards and may only return `deny` or `pass` (abstain).
   * They cannot be overridden or bypassed by earlier guards.
   */
  monotonic?: boolean;
  check(call: AgentGuardCall): AgentGuardVerdict | void | Promise<AgentGuardVerdict | void>;
}

export interface AgentGuardOutcome {
  decision: "pass" | "deny" | "ask";
  reason?: string;
  source?: string;
}

interface StoredGuard {
  plugin: string;
  id: string;
  priority: number;
  matcher?: string | RegExp;
  onError: AgentGuardOnError;
  timeoutMs: number;
  monotonic: boolean;
  check: AgentGuardRegistration["check"];
}

const DEFAULT_TIMEOUT_MS = 3_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 10_000;
const REASON_LIMIT = 500;

const host = globalThis as typeof globalThis & {
  projectorAgentGuards?: Map<string, StoredGuard>;
};

function registry(): Map<string, StoredGuard> {
  return (host.projectorAgentGuards ??= new Map());
}

function keyOf(plugin: string, id: string): string {
  return `${plugin}\0${id}`;
}

function clampTimeout(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(value)));
}

function sanitizeReason(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  return value.trim().slice(0, REASON_LIMIT);
}

function matchesTool(matcher: string | RegExp | undefined, tool: string): boolean {
  if (!matcher) return true;
  if (typeof matcher === "string") return matcher === tool;
  return matcher.test(tool);
}

function compareGuards(left: StoredGuard, right: StoredGuard): number {
  if (left.priority !== right.priority) return right.priority - left.priority;
  if (left.plugin !== right.plugin) return left.plugin.localeCompare(right.plugin);
  return left.id.localeCompare(right.id);
}

/** Registers a tool-call guard owned by `plugin`; returns an idempotent disposer. */
export function registerAgentGuard(
  plugin: string,
  registration: AgentGuardRegistration,
): () => void {
  if (!plugin || typeof plugin !== "string") throw new Error("Укажите имя плагина для охранника");
  if (!registration || typeof registration.id !== "string" || !registration.id.trim())
    throw new Error("Охранник должен указать непустой id");
  if (typeof registration.check !== "function")
    throw new Error(`Охранник ${registration.id} должен предоставить функцию check`);
  if (
    registration.onError !== undefined &&
    registration.onError !== "pass" &&
    registration.onError !== "deny"
  )
    throw new Error(`Охранник ${registration.id}: onError должен быть "pass" или "deny"`);

  const id = registration.id.trim();
  const key = keyOf(plugin, id);
  if (registry().has(key)) throw new Error(`Охранник ${id} уже зарегистрирован плагином ${plugin}`);

  const stored: StoredGuard = {
    plugin,
    id,
    priority:
      typeof registration.priority === "number" && Number.isFinite(registration.priority)
        ? registration.priority
        : 0,
    matcher: registration.matcher,
    onError: registration.onError ?? "pass",
    timeoutMs: clampTimeout(registration.timeoutMs),
    monotonic: registration.monotonic === true,
    check: (call) => registration.check(call),
  };
  registry().set(key, stored);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (registry().get(key) === stored) registry().delete(key);
  };
}

/** Lists currently registered guards (sorted in execution order). */
export function listAgentGuards(): {
  plugin: string;
  id: string;
  priority: number;
  onError: AgentGuardOnError;
  monotonic: boolean;
}[] {
  return [...registry().values()].sort(compareGuards).map((guard) => ({
    plugin: guard.plugin,
    id: guard.id,
    priority: guard.priority,
    onError: guard.onError,
    monotonic: guard.monotonic,
  }));
}

/** Removes registered guards for one plugin or all plugins (primarily for cleanup and tests). */
export function clearAgentGuards(plugin?: string): void {
  if (!plugin) {
    registry().clear();
    return;
  }
  for (const [key, guard] of registry()) {
    if (guard.plugin === plugin) registry().delete(key);
  }
}

async function runGuard(guard: StoredGuard, call: AgentGuardCall): Promise<AgentGuardVerdict> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const verdict = await Promise.race([
      Promise.resolve().then(() => guard.check(call)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`таймаут ${guard.timeoutMs} мс`)),
          guard.timeoutMs,
        );
        timer.unref?.();
      }),
    ]);
    if (!verdict || typeof verdict !== "object") return { decision: "pass" };
    if (verdict.decision === "deny") {
      return { decision: "deny", reason: sanitizeReason(verdict.reason, "Запрещено охранником") };
    }
    if (verdict.decision === "ask" && !guard.monotonic) {
      return {
        decision: "ask",
        ...(verdict.reason ? { reason: sanitizeReason(verdict.reason, "") } : {}),
      };
    }
    return { decision: "pass" };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (guard.onError === "deny") {
      return {
        decision: "deny",
        reason: sanitizeReason(`Сбой охранника: ${detail}`, "Сбой охранника"),
      };
    }
    console.warn(`Охранник ${guard.plugin}/${guard.id} пропущен из-за ошибки: ${detail}`);
    return { decision: "pass" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Evaluates all matching guards for a tool call.
 * Regular guards run first, followed by monotonic guards (`deny | pass` only).
 * First `deny` short-circuits immediately; `ask` is returned if no guard denied.
 */
export async function evaluateAgentGuards(call: AgentGuardCall): Promise<AgentGuardOutcome> {
  const matching = [...registry().values()].filter((guard) =>
    matchesTool(guard.matcher, call.tool),
  );
  if (!matching.length) return { decision: "pass" };

  const regular = matching.filter((guard) => !guard.monotonic).sort(compareGuards);
  const monotonic = matching.filter((guard) => guard.monotonic).sort(compareGuards);

  let askOutcome: AgentGuardOutcome | undefined;

  for (const guard of regular) {
    const source = `${guard.plugin}/${guard.id}`;
    const verdict = await runGuard(guard, call);
    if (verdict.decision === "deny") {
      return { decision: "deny", reason: verdict.reason, source };
    }
    if (verdict.decision === "ask" && !askOutcome) {
      askOutcome = {
        decision: "ask",
        ...(verdict.reason ? { reason: verdict.reason } : {}),
        source,
      };
    }
  }

  for (const guard of monotonic) {
    const source = `${guard.plugin}/${guard.id}`;
    const verdict = await runGuard(guard, call);
    if (verdict.decision === "deny") {
      return { decision: "deny", reason: verdict.reason, source };
    }
  }

  return askOutcome ?? { decision: "pass" };
}
