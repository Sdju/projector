import { reactive } from "vue";
import {
  quotaScopesOf,
  type QuotaScope,
  type QuotaScopeWindow,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import type { ContextMenuItem } from "../../../common/ui/context-menu.ts";
import { reportError } from "../../../common/utilities/notice.ts";

/** Minimal agent shape needed by quota controls; keeps the usage adapter independent of catalog. */
interface QuotaAgent {
  backend: string;
  title: string;
  usageProps?: Record<string, unknown>;
}

const state = reactive({ ids: [] as string[], loaded: false });
let loading: Promise<string[]> | undefined;

async function call(init?: RequestInit): Promise<string[]> {
  if (typeof fetch !== "function") {
    state.loaded = true;
    return state.ids;
  }
  const response = await fetch("/api/agent/quota-force", {
    cache: "no-store",
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as { forced?: unknown; error?: string };
  if (!response.ok) throw new Error(data.error || "Не удалось сохранить форсирование квоты");
  const forced = Array.isArray(data.forced)
    ? data.forced.filter((id): id is string => typeof id === "string")
    : [];
  state.ids = forced;
  state.loaded = true;
  return forced;
}

export function forcedQuotaIds(): readonly string[] {
  return state.ids;
}

export function isQuotaScopeForced(id: string): boolean {
  return state.ids.includes(id);
}

export async function loadQuotaForce(): Promise<string[]> {
  if (state.loaded) return state.ids;
  if (loading) return loading;
  loading = call().finally(() => {
    loading = undefined;
  });
  return loading;
}

export async function toggleQuotaForce(id: string): Promise<string[]> {
  const current = state.loaded ? state.ids : await loadQuotaForce();
  const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
  return call({ method: "PUT", body: JSON.stringify({ forced: next }) });
}

function windowsOf(agent: QuotaAgent): QuotaScopeWindow[] {
  const windows = agent.usageProps?.windows;
  return Array.isArray(windows) ? (windows as QuotaScopeWindow[]) : [];
}

export function quotaScopesForAgent(agent: QuotaAgent): QuotaScope[] {
  return quotaScopesOf(agent.backend, agent.title, windowsOf(agent));
}

/** Right-click actions: force this agent's quota families in the router. */
export function quotaForceMenuItems(agent: QuotaAgent): ContextMenuItem[] {
  void state.ids;
  const scopes = quotaScopesForAgent(agent);
  return scopes.map((scope, index) => {
    const on = state.ids.includes(scope.id);
    return {
      id: `quota-force:${scope.id}`,
      separator: index === 0,
      label: on ? `Снять форсирование ${scope.label}` : `Форсировать ${scope.label}`,
      icon: on ? "circle-check" : "sparkles",
      run: async () => {
        try {
          await toggleQuotaForce(scope.id);
        } catch (error) {
          reportError(error instanceof Error ? error.message : String(error), undefined, 15000, {
            hint: `Форсирование ${scope.label}`,
          });
        }
      },
    };
  });
}
