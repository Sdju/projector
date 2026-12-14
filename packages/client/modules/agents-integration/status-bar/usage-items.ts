import type { Component } from "vue";
import type { IconName } from "../../../common/icons/registry.ts";
import type { ContextMenuItem } from "../../../common/ui/context-menu.ts";
import { clientAgents } from "../catalog/index.ts";
import { ProviderBalanceIndicator } from "../provider/index.ts";
import {
  AgentUsageIndicator,
  forcedQuotaIds,
  loadQuotaForce,
  quotaForceMenuItems,
  usageRefreshMenuItem,
} from "../usage/index.ts";

/**
 * Один индикатор лимитов в статусной строке. Идентификатор не зависит от порядка отрисовки:
 * по нему сохраняются видимость и место индикатора, поэтому он же уходит в IDE-команды.
 */
export interface UsageBarItem {
  id: string;
  title: string;
  icon: IconName;
  component: Component;
  props?: Record<string, unknown>;
  /** Right-click actions the shared dock menu adds for this indicator. */
  menu?: ContextMenuItem[];
}

/**
 * Индикаторы всех включённых агентов и общий баланс кошельков. Отключённый агент не попадает
 * в список: его сервис не должен опрашиваться только ради скрытой строки.
 */
export function usageBarItems(enabled?: (program: string) => boolean): UsageBarItem[] {
  void loadQuotaForce().catch(() => undefined);
  void forcedQuotaIds();
  const items: UsageBarItem[] = clientAgents().flatMap((agent) => {
    const usage = agent.usage ?? (agent.usageUrl ? AgentUsageIndicator : undefined);
    if (!usage || !(enabled?.(agent.program) ?? true)) return [];
    const shared = !agent.usage && Boolean(agent.usageUrl);
    const menu = [
      ...(shared ? [usageRefreshMenuItem(agent.backend, agent.title)] : []),
      ...quotaForceMenuItems(agent),
    ];
    return [
      {
        id: `usage:${agent.backend}`,
        title: agent.title,
        icon: agent.icon,
        component: usage,
        props: agent.usageProps,
        // Refresh and force run through the indicator's own actions, not the dock catalog.
        ...(menu.length ? { menu } : {}),
      },
    ];
  });
  items.push({
    id: "balance",
    title: "Баланс провайдеров",
    icon: "wallet",
    component: ProviderBalanceIndicator,
  });
  return items;
}
