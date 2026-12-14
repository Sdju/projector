<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import {
  quotaScopeId,
  USAGE_PERIOD_SECONDS,
  usageWindowTicks,
  type AgentUsage,
  type AgentUsageWindowDefinition,
} from "@ai-projector/core/modules/usage-analytics/index.ts";
import UsageIndicator from "../_/UsageIndicator.vue";
import { useAgentUsageIndicator } from "../_/use-agent-usage-indicator.ts";
import type { UsageWindowData, UsageWindowDefinition } from "../_/usage-windows.ts";
import { registerUsageRefresh } from "./usage-actions.ts";
import { isQuotaScopeForced } from "./quota-force.ts";

const props = defineProps<{
  usageUrl?: string;
  title?: string;
  agentId?: string;
  /** The agent icon; without one the shared indicator draws a terminal. */
  icon?: string;
  /** Windows the agent labels itself; absent uses the generic subscription windows. */
  windows?: readonly AgentUsageWindowDefinition[];
}>();

const fallbackDefinitions: readonly UsageWindowDefinition[] = [
  {
    name: "rolling",
    label: "5 часов",
    shortLabel: "5ч",
    periodSeconds: USAGE_PERIOD_SECONDS.hours5,
    ticks: usageWindowTicks(USAGE_PERIOD_SECONDS.hours5),
  },
  {
    name: "weekly",
    label: "Неделя",
    shortLabel: "нед",
    periodSeconds: USAGE_PERIOD_SECONDS.week,
    ticks: usageWindowTicks(USAGE_PERIOD_SECONDS.week),
  },
  {
    name: "monthly",
    label: "Месяц",
    shortLabel: "мес",
    periodSeconds: USAGE_PERIOD_SECONDS.month,
    ticks: usageWindowTicks(USAGE_PERIOD_SECONDS.month),
  },
  {
    name: "daily",
    label: "День",
    shortLabel: "день",
    periodSeconds: 86400,
    ticks: usageWindowTicks(86400),
  },
  {
    name: "default",
    label: "Лимит",
    shortLabel: "лимит",
    periodSeconds: 0,
    ticks: usageWindowTicks(0),
  },
];
const definitions = props.windows?.length
  ? props.windows.map((window): UsageWindowDefinition => ({
      name: window.name,
      label: window.label,
      shortLabel: window.shortLabel,
      ...(window.group ? { group: window.group } : {}),
      ...(window.groupShort ? { groupShort: window.groupShort } : {}),
      periodSeconds: window.periodSeconds,
      ticks: window.ticks?.length ? window.ticks : usageWindowTicks(window.periodSeconds),
    }))
  : fallbackDefinitions;
const agent = props.agentId ?? "agent";
const slug = agent.replace(/[^a-z0-9._-]/gi, "-");
const cycleId = `ide.${slug}.usage.window.cycle`;
const refreshId = `ide.${slug}.usage.refresh`;
const refreshing = ref(false);
const { selected, remaining, tone, tooltipRows, tooltip, commands, refresh } =
  useAgentUsageIndicator<AgentUsage, string>({
    agent,
    title: props.title ?? "Агент",
    endpoint: props.usageUrl ?? "",
    definitions,
    cycleOrder: definitions.map((definition) => definition.name),
    initial: definitions[0]!.name,
    usage: (value) => value,
    windows: (value) =>
      value?.windows as Partial<Record<string, UsageWindowData>> | null | undefined,
    command: {
      id: cycleId,
      title: `Переключить отображаемый лимит ${props.title ?? "агента"}`,
      description:
        "Меняет окно индикатора лимитов агента, пропуская отсутствующие окна. Не тратит квоту.",
    },
  });

/** The one manual action every agent gets: ask for a fresh read instead of the cached answer. */
async function refreshNow(): Promise<void> {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    await refresh("user");
  } finally {
    refreshing.value = false;
  }
}

commands.scope.registerCommand({
  id: refreshId,
  title: `Обновить лимиты ${props.title ?? "агента"} сейчас`,
  description:
    "Просит сервер перечитать лимиты этого агента немедленно, обходя обычный интервал и backoff после ошибок.",
  enabled: () => !refreshing.value,
  run: refreshNow,
});

// The dock's right-click menu carries the action: the menu does not know this scope's commands.
let stopRefreshAction: (() => void) | undefined;
onMounted(() => {
  stopRefreshAction = registerUsageRefresh(agent, () => commands.run(refreshId));
});
onBeforeUnmount(() => stopRefreshAction?.());

const displayTooltip = computed(() =>
  refreshing.value ? `${props.title ?? "Агент"} · проверка лимитов…` : tooltip.value,
);
const forced = computed(() => isQuotaScopeForced(quotaScopeId(agent, selected.value.group)));
const displayRows = computed(() =>
  tooltipRows.value.map((row) => ({
    ...row,
    forced: isQuotaScopeForced(quotaScopeId(agent, row.group)),
  })),
);
/** One period for every window is already clear from the tooltip; the status bar names the quota. */
const uniformPeriod = new Set(definitions.map((definition) => definition.shortLabel)).size === 1;
const prefix = computed(() => {
  const group = selected.value.groupShort ?? selected.value.group;
  if (!group) return selected.value.shortLabel;
  return uniformPeriod ? group : `${group} ${selected.value.shortLabel}`;
});
</script>

<template>
  <UsageIndicator
    class="agent-usage"
    :title="title ?? 'Агент'"
    :tooltip="displayTooltip"
    :remaining="remaining"
    :tone="tone"
    :forced="forced"
    :prefix="prefix"
    :meter-label="`Остаток лимита ${title ?? 'агента'}: ${selected.label}`"
    :rows="displayRows"
    interactive
    @cycle="commands.run(cycleId)"
  >
    <template #icon><ProjectorIcon :name="icon ?? 'terminal'" /></template>
  </UsageIndicator>
</template>
