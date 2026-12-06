import type { AgentRouter } from "./types.ts";

export const BUILTIN_AUTO_ROUTER_ID = "auto";

/**
 * Built-in Herdr-style meta-router available out of the box.
 * Evaluates its ordered pre-selected options against task heuristics and falls back down the list.
 */
export const DEFAULT_AUTO_ROUTER: AgentRouter = {
  id: BUILTIN_AUTO_ROUTER_ID,
  name: "Авто (встроенный)",
  description:
    "Автоматически выбирает лучший вариант из отсортированного списка роутеров, агентов и моделей по эвристикам задачи.",
  builtin: true,
  autoDiscover: true,
  strategy: "smart",
  unknownQuota: "allow",
  cooldownSeconds: 120,
  candidates: [],
  options: [
    {
      id: "opt-vision",
      name: "Изображения (vision)",
      enabled: true,
      tier: "balanced",
      when: { hasImages: true },
    },
    {
      id: "opt-deep",
      name: "Сложные задачи и ревью (deep)",
      enabled: true,
      tier: "deep",
      when: { complexity: ["high"] },
    },
    {
      id: "opt-balanced",
      name: "Повседневная разработка (balanced)",
      enabled: true,
      tier: "balanced",
      when: { complexity: ["medium"] },
    },
    {
      id: "opt-fast",
      name: "Быстрые простые запросы (fast)",
      enabled: true,
      tier: "fast",
      when: { complexity: ["low"] },
    },
  ],
};

export function isBuiltinRouterId(id: string): boolean {
  return id === BUILTIN_AUTO_ROUTER_ID;
}
