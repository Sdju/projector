import type { AgentTurn } from "../modules/agent-core/index.ts";
import {
  registerTrajectoryAdapter,
  trajectoryFromTurns,
  type TrajectoryAdapter,
  type TrajectoryData,
} from "../modules/agent-trajectory/index.ts";
import { registerClientAgent } from "../modules/agents-integration/catalog/index.ts";
import { antigravityAgent } from "../modules/agents-integration/antigravity/index.ts";
import { codexAgent } from "../modules/agents-integration/codex/index.ts";
import { opencodeAgent } from "../modules/agents-integration/opencode/index.ts";
import { kimiAgent } from "../modules/agents-integration/kimi/index.ts";
import { projectorAgent } from "../modules/agents-integration/projector/index.ts";

function requestStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

/** The built-in agent keeps its transcript in the chat, so its trajectory is the chat turns. */
export const projectorTrajectoryAdapter: TrajectoryAdapter = {
  id: "projector",
  label: "Projector",
  canHandle: (session) => session.backend === "projector" || !session.backend,
  unavailableMessage: "Адаптер projector требует сессию Projector",
  async generate(session, context) {
    const turns = await context.loadTurns();
    return {
      data: trajectoryFromTurns(turns, { busy: session.busy === true }),
      ...(session.title ? { title: session.title } : {}),
      source: "projector",
    };
  },
};

/** OpenCode keeps steps, timings and usage in SQLite; only an explicit native session has them. */
export const openCodeTrajectoryAdapter: TrajectoryAdapter = {
  id: "opencode",
  label: "OpenCode · шаги и usage",
  canHandle: (session) => session.backend === "opencode" && !!session.session && !session.chat,
  fallbackWhenUnavailable: (session) => session.backend === "opencode",
  unavailableMessage: "Адаптер opencode требует сессию OpenCode",
  async generate(session, context) {
    const payload = await context.request<{
      title?: string;
      subtitle?: string;
      data: TrajectoryData;
      source?: string;
    }>("/api/opencode/trajectory", {
      projectId: session.projectId,
      sessionId: session.session,
    });
    return {
      data: payload.data,
      ...(payload.title ? { title: payload.title } : {}),
      ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
      source: "opencode",
    };
  },
  async loadTurns(session, request) {
    const data = await request<{ turns: AgentTurn[] }>("/api/opencode/trajectory", {
      projectId: session.projectId,
      sessionId: session.session,
      format: "turns",
    });
    return data.turns;
  },
  canFallback(error) {
    const status = requestStatus(error);
    return status !== 403 && status !== 404;
  },
};

/**
 * The agents the client knows. The composition is the only place that names them: each one is a
 * module of its own and the shared code works through the catalog. Registering again replaces.
 */
export function registerBuiltinClientAgents(): void {
  for (const agent of [projectorAgent, codexAgent, opencodeAgent, kimiAgent, antigravityAgent])
    registerClientAgent(agent);
  registerTrajectoryAdapter(projectorTrajectoryAdapter);
  registerTrajectoryAdapter(openCodeTrajectoryAdapter);
}
