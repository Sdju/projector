import { normalizeRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { agentNeedsClientHistory } from "../agent/index.ts";
import { resolveAgentRoute } from "./route.ts";

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export async function resolveOptionalRoute(
  routerId: string | undefined,
  context: { message: string; roleId?: string; projectId?: string; allowedBackends?: string[] },
): Promise<{ backend: string; selection: Record<string, string> } | undefined> {
  const id = routerId?.trim();
  if (!id) return undefined;
  const routed = await resolveAgentRoute(id, context);
  return { backend: routed.decision.chosen.backend, selection: routed.decision.chosen.selection };
}

/**
 * Applies a router (from `body.routerId` or `body.role.routerId`) to an incoming `POST /api/agent`
 * request body, selecting the target execution backend and merging its selection.
 */
export async function applyRouterToRunBody(body: Record<string, unknown>): Promise<void> {
  if (str(body.attach)) return;
  const role = normalizeRoleSnapshot(body.role);
  const routerId = str(body.routerId) || role?.routerId || "";
  if (!routerId) return;
  const sessionId = str(body.sessionId);
  const existingBackend = str(body.backend);
  if (sessionId && existingBackend && !agentNeedsClientHistory(existingBackend)) return;
  const routed = await resolveAgentRoute(routerId, {
    message: str(body.message),
    parts: Array.isArray(body.parts) ? (body.parts as never) : undefined,
    history: Array.isArray(body.history) ? (body.history as never) : undefined,
    roleId: role?.roleId,
    projectId: str(body.projectId) || undefined,
  });
  const baseSelection =
    body.selection && typeof body.selection === "object" && !Array.isArray(body.selection)
      ? (body.selection as Record<string, string>)
      : {};
  body.backend = routed.decision.chosen.backend;
  body.routerId = routerId;
  body.selection = { ...baseSelection, ...routed.decision.chosen.selection };
}
