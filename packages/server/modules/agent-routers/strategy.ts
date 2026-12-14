import type { AgentRouterStrategy } from "@ai-projector/core/modules/agent-router/index.ts";

import type { AgentHistoryTurn } from "../providers/index.ts";
import type { MessagePart } from "../agent/index.ts";
import type { PaceWindow } from "./pace.ts";

export interface RouteTaskContext {
  message: string;
  parts?: readonly MessagePart[];
  history?: readonly AgentHistoryTurn[];
  roleId?: string;
  projectId?: string;
  /** Optional restriction to specific backend ids (e.g. `["projector"]` for read-only tasks). */
  allowedBackends?: readonly string[];
}

/** The selector receives only eligible choices. Provider credentials stay with the executor. */
export interface RouteChoice {
  readonly id: string;
  readonly backend: string;
  readonly selection: Readonly<Record<string, string>>;
  readonly pace?: { readonly delta: number; readonly hot: boolean };
  /** All active windows that apply to this choice, not only the tightest one. */
  readonly windows?: readonly PaceWindow[];
  /** First candidate of the router. */
  readonly preferred?: boolean;
  /** Chosen by the previous decision of the same router. */
  readonly previous?: boolean;
  readonly remainingPercent?: number;
  readonly balance?: number;
}
export type RouteStrategy = (
  choices: readonly RouteChoice[],
  context: Readonly<RouteTaskContext>,
) => readonly string[] | Promise<readonly string[]>;

const ids = (choices: readonly RouteChoice[]) => choices.map((c) => c.id);
function byPace(
  compare: (a: NonNullable<RouteChoice["pace"]>, b: NonNullable<RouteChoice["pace"]>) => number,
): RouteStrategy {
  return (choices) =>
    ids(
      [...choices].sort((a, b) =>
        a.pace && b.pace ? compare(a.pace, b.pace) : Number(!!b.pace) - Number(!!a.pace),
      ),
    );
}

/** Router v4.1, calibrated set ID 422 (percent and hours). */
export const UTILITY_PARAMS = {
  /** Weight of the senior window's surplus over its schedule. */
  lead: 2,
  /** Weight of the late-cycle term √x·√((1−s)/s). */
  late: 0.003,
  p: 2,
  q: 2,
  K: 1,
  R0: 10,
  Tf: 1,
  B: 0.1,
  /** Hysteresis: keep the previous choice while it trails the best by at most H. */
  H: 0.1,
} as const;
const MIN_HOURS = 1 / 60;
const MIN_REMAINING = 1e-9;

function seniorWindow(windows: readonly PaceWindow[]) {
  return windows.reduce((best, w) => {
    const diff = (w.periodSeconds ?? 0) - (best.periodSeconds ?? 0);
    return diff > 0 || (diff === 0 && w.name < best.name) ? w : best;
  });
}

/**
 * U = x + lead·(x − s) + late·√x·√((1−s)/s) − ΣF + B·preferred, where x is the senior window's
 * remaining share and s its share of the period left before reset, so the senior window is spent
 * along its schedule. F = K·max(0, R0/r − 1)^p·(T/(T+Tf))^q penalises every low window.
 * Without a reset time or period the senior term is skipped and the fear multiplier is 1.
 */
export function utilityOf(
  choice: Pick<RouteChoice, "windows" | "preferred" | "remainingPercent">,
  params: typeof UTILITY_PARAMS = UTILITY_PARAMS,
): { utility: number; fear: number } | undefined {
  const windows =
    choice.windows ??
    (choice.remainingPercent === undefined
      ? []
      : [{ name: "plan", remainingPercent: choice.remainingPercent }]);
  if (!windows.length) return;
  const { lead, late, p, q, K, R0, Tf, B } = params;
  const hours = (w: PaceWindow) =>
    w.hoursToReset === undefined ? undefined : Math.max(MIN_HOURS, w.hoursToReset);
  const senior = seniorWindow(windows);
  const seniorHours = hours(senior);
  let attraction = 0;
  if (seniorHours !== undefined && senior.periodSeconds) {
    const x = senior.remainingPercent / 100;
    const s = Math.min(1, seniorHours / (senior.periodSeconds / 3600));
    attraction = x + lead * (x - s) + late * Math.sqrt(x) * Math.sqrt((1 - s) / s);
  }
  let fear = 0;
  for (const w of windows) {
    const t = hours(w);
    const shortage = Math.max(0, R0 / Math.max(MIN_REMAINING, w.remainingPercent) - 1);
    fear += K * shortage ** p * (t === undefined ? 1 : (t / (t + Tf)) ** q);
  }
  return { utility: attraction - fear + (choice.preferred ? B : 0), fear };
}

const byUtility: RouteStrategy = (choices) => {
  const scored = choices
    .map((choice, index) => ({ choice, index, score: utilityOf(choice) }))
    .sort((a, b) => {
      if (!a.score || !b.score) return Number(!!b.score) - Number(!!a.score) || a.index - b.index;
      return b.score.utility - a.score.utility || a.score.fear - b.score.fear || a.index - b.index;
    });
  const best = scored[0]?.score;
  const kept = scored.findIndex((entry) => entry.choice.previous);
  const previous = scored[kept]?.score;
  if (best && previous && kept > 0 && best.utility - previous.utility <= UTILITY_PARAMS.H)
    scored.unshift(...scored.splice(kept, 1));
  return scored.map((entry) => entry.choice.id);
};

export const strategies: Record<AgentRouterStrategy, RouteStrategy> = {
  ordered: ids,
  pace: byPace((a, b) => b.delta - a.delta),
  cascade: byPace((a, b) => Number(a.hot) - Number(b.hot)),
  utility: byUtility,
};
