import type { AgentRouterStrategy } from "@ai-projector/core/modules/agent-router/index.ts";

import type { AgentHistoryTurn } from "../providers/index.ts";
import type { MessagePart } from "../agent/index.ts";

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
export const strategies: Record<AgentRouterStrategy, RouteStrategy> = {
  ordered: ids,
  pace: byPace((a, b) => b.delta - a.delta),
  cascade: byPace((a, b) => Number(a.hot) - Number(b.hot)),
};
