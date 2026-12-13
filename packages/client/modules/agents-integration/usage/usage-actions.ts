import type { ContextMenuItem } from "../../../common/ui/context-menu.ts";

/**
 * The dock menu does not know command scopes, so an indicator exposes its own "refresh now" action
 * here; the menu item runs it, and the action still goes through the indicator's `ide.*` command.
 */
const refreshers = new Map<string, Set<() => void>>();

/** Registers the refresh action of a mounted indicator; several mounts of one agent may exist. */
export function registerUsageRefresh(agent: string, refresh: () => void): () => void {
  const known = refreshers.get(agent) ?? new Set<() => void>();
  known.add(refresh);
  refreshers.set(agent, known);
  return () => {
    known.delete(refresh);
    if (!known.size) refreshers.delete(agent);
  };
}

/** One right-click action for a limits indicator: ask the server for a fresh read. */
export function usageRefreshMenuItem(agent: string, title: string): ContextMenuItem {
  return {
    id: `usage-refresh:${agent}`,
    label: `Обновить лимиты ${title} сейчас`,
    icon: "refresh-cw",
    run: () => refreshers.get(agent)?.values().next().value?.(),
  };
}
