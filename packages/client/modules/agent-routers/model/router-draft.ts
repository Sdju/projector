import {
  copyAgentRouter,
  type AgentRouter,
  type AgentRouterCandidate,
  type AgentRouterStrategy,
} from "@ai-projector/core/modules/agent-router/index.ts";

export const STRATEGY_LABEL: Record<AgentRouterStrategy, string> = {
  ordered: "Строго по порядку",
  cascade: "По порядку, без перерасхода",
  pace: "Наибольший запас к плану",
  utility: "Ровный график, без лишних переключений",
};

export const STRATEGY_HINTS: Record<AgentRouterStrategy, string> = {
  cascade:
    "Идём по списку, но пропускаем тех, кто тратит быстрее плана больше чем на 8 п. п. Если так у всех, берём первого.",
  pace: "Список не важен: берём того, у кого больше всего неистраченного относительно плана. Список решает только ничью.",
  ordered: "Всегда первый по списку, пока его квота не исчерпана. Расход не учитывается.",
  utility:
    "Тратим каждую подписку ровно по её недельному или месячному периоду. Обходим исполнителей, у которых в любом окне (5 ч, неделя, месяц) осталось меньше 10%. Не переключаемся с прошлого выбора ради небольшого выигрыша. Первый по списку немного в приоритете.",
};

export interface RouterDraft {
  name: string;
  description: string;
  strategy: AgentRouterStrategy;
  unknownQuota: "allow" | "skip";
  cooldownSeconds: number;
  candidates: AgentRouterCandidate[];
}

export function createRouterDraft(): RouterDraft {
  return {
    name: "",
    description: "",
    strategy: "cascade",
    unknownQuota: "allow",
    cooldownSeconds: 120,
    candidates: [],
  };
}

export function adoptRouterDraft(draft: RouterDraft, router: AgentRouter): void {
  const copy = copyAgentRouter(router);
  draft.name = copy.name;
  draft.description = copy.description ?? "";
  draft.strategy = copy.strategy;
  draft.unknownQuota = copy.unknownQuota ?? "allow";
  draft.cooldownSeconds = copy.cooldownSeconds ?? 120;
  draft.candidates = copy.candidates;
}

export function payloadOfRouterDraft(draft: RouterDraft): Partial<AgentRouter> {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || undefined,
    strategy: draft.strategy,
    unknownQuota: draft.unknownQuota,
    cooldownSeconds: Number.isFinite(draft.cooldownSeconds) ? draft.cooldownSeconds : 120,
    candidates: draft.candidates.map((item) => ({
      ...item,
      selection: item.selection ? { ...item.selection } : undefined,
    })),
  };
}
