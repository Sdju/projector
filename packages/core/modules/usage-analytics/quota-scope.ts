export interface QuotaScopeWindow {
  name: string;
  group?: string;
  groupShort?: string;
}

export interface QuotaScope {
  id: string;
  label: string;
  group?: string;
}

export interface QuotaScopeMatch {
  id: string;
  label: string;
}

const SCOPE_SEP = "::";
const MAX_SCOPES = 32;
const MAX_SCOPE_LEN = 200;

/** Stable id of a quota family: the agent, or `agent::group` when windows share a heading. */
export function quotaScopeId(backend: string, group?: string): string {
  return group ? `${backend}${SCOPE_SEP}${group}` : backend;
}

export function quotaScopeLabel(
  window: Pick<QuotaScopeWindow, "group" | "groupShort">,
  fallback: string,
): string {
  return window.groupShort || window.group || fallback;
}

/** Unique quota families the status bar can force for this agent. */
export function quotaScopesOf(
  backend: string,
  title: string,
  windows: readonly QuotaScopeWindow[] | undefined,
): QuotaScope[] {
  if (!windows?.length) return [{ id: quotaScopeId(backend), label: title }];
  const seen = new Map<string, QuotaScope>();
  for (const window of windows) {
    const id = quotaScopeId(backend, window.group);
    if (seen.has(id)) continue;
    seen.set(id, {
      id,
      label: quotaScopeLabel(window, title),
      ...(window.group ? { group: window.group } : {}),
    });
  }
  return [...seen.values()];
}

export function normalizeForcedQuotaScopes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim().slice(0, MAX_SCOPE_LEN);
    if (!id || out.includes(id)) continue;
    out.push(id);
    if (out.length >= MAX_SCOPES) break;
  }
  return out;
}

/**
 * Which forced family this candidate belongs to. `select` returning an empty list means the
 * model does not spend this agent's quota, so it never matches.
 */
export function matchingQuotaScope(
  backend: string,
  selection: Record<string, string> | undefined,
  forced: ReadonlySet<string>,
  definitions: readonly QuotaScopeWindow[] | undefined,
  select?: (selection: Record<string, string>, names: readonly string[]) => readonly string[],
): QuotaScopeMatch | undefined {
  if (!forced.size) return;
  const names = definitions?.map((window) => window.name) ?? [];
  const selected = select?.(selection ?? {}, names);
  const applicable = selected === undefined ? names : selected;
  if (definitions?.length) {
    if (!applicable.length) return;
    for (const window of definitions) {
      if (!applicable.includes(window.name)) continue;
      const id = quotaScopeId(backend, window.group);
      if (forced.has(id)) return { id, label: quotaScopeLabel(window, backend) };
    }
    return;
  }
  const id = quotaScopeId(backend);
  return forced.has(id) ? { id, label: backend } : undefined;
}

/**
 * Forced candidates stay first, in the router's own list order. Everyone else keeps the
 * strategy order. Exhausted or otherwise ineligible ids are already absent from both lists.
 */
export function applyForcedQuotaOrder(
  routerCandidateIds: readonly string[],
  strategyOrder: readonly string[],
  forcedCandidateIds: ReadonlySet<string>,
): string[] {
  if (!forcedCandidateIds.size) return [...strategyOrder];
  const eligible = new Set(strategyOrder);
  const forced = routerCandidateIds.filter((id) => forcedCandidateIds.has(id) && eligible.has(id));
  const rest = strategyOrder.filter((id) => !forcedCandidateIds.has(id));
  return [...forced, ...rest];
}
