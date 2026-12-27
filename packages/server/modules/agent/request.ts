import { loadProjects } from "../projects/index.ts";
import { assertAgentRunnable, resolveAgentBackend } from "./registry.ts";
import { selectionFrom } from "./controls.ts";
import { worktreeCwd, createWorktree } from "./worktrees.ts";
import { asString } from "../transport/index.ts";
import { normalizeJudgeOverride } from "@ai-projector/core/modules/agent-judge/index.ts";
import { sanitizeMessageParts } from "@ai-projector/core/modules/agent-message/index.ts";
import { normalizeRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import { ensureBotWorkspace, verifiedBotRole } from "../agent-bots/index.ts";

import type { MessagePart } from "./index.ts";
import type { AgentHistoryTool, AgentHistoryTurn } from "../providers/index.ts";

/** Calls an earlier answer made; malformed ones are dropped, sizes bounded. */
export function historyTools(value: unknown): AgentHistoryTool[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap((item): AgentHistoryTool[] => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const id = asString(row.id);
    const name = asString(row.name);
    if (!id || !name) return [];
    return [
      {
        id: id.slice(0, 200),
        name: name.slice(0, 100),
        ...(typeof row.input === "string" ? { input: row.input.slice(0, 20_000) } : {}),
        output: asString(row.output).slice(0, 20_000),
        ...(row.failed === true ? { failed: true } : {}),
      },
    ];
  });
}

/** The chips of a message; anything that is not a well-formed part is dropped. */
export function partsFrom(value: unknown): MessagePart[] | undefined {
  return sanitizeMessageParts(value, { requireChips: true });
}

/** A new request from the body of `POST /api/agent`. */
export async function requestFrom(body: Record<string, unknown>) {
  const message = asString(body.message);
  if (!message) throw new Error("Напишите сообщение агенту");
  const projectId = asString(body.projectId);
  if (typeof body.backend === "string" && body.backend)
    assertAgentRunnable(body.backend, projectId);
  const backend = resolveAgentBackend(body.backend);
  const project = projectId
    ? (await loadProjects()).find((item) => item.id === projectId)
    : undefined;
  if (projectId && !project) throw new Error("Проект не найден");
  let folder = project?.path;
  let worktree: { id: string; branch: string } | undefined;
  const reused = asString(body.worktree);
  if (project && reused) folder = await worktreeCwd(project.id, reused, project.path);
  else if (project && body.isolate === true && !asString(body.sessionId)) {
    const copy = await createWorktree(project.id, project.path);
    folder = copy.cwd;
    worktree = { id: copy.id, branch: copy.branch };
  }
  const history = Array.isArray(body.history)
    ? body.history.flatMap((item): AgentHistoryTurn[] => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const role = row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : null;
        const content = asString(row.content);
        const tools = historyTools(row.tools);
        if (!role || (!content && !tools.length)) return [];
        return [{ role, content, ...(tools.length ? { tools } : {}) }];
      })
    : [];
  const role = await verifiedBotRole(normalizeRoleSnapshot(body.role), projectId || undefined);
  if (!folder && role?.botId) folder = await ensureBotWorkspace(role.botId);
  const request = {
    message,
    parts: partsFrom(body.parts),
    history,
    backend,
    permissionMode: asString(body.permissionMode) || undefined,
    selection: selectionFrom(body.selection),
    role,
    routerId: asString(body.routerId) || undefined,
    sessionId: asString(body.sessionId) || undefined,
    messageId: asString(body.messageId) || undefined,
    tail: asString(body.tail) || undefined,
    features: Array.isArray(body.features)
      ? body.features.filter((id): id is string => typeof id === "string").slice(0, 50)
      : undefined,
    judge: normalizeJudgeOverride(body.judge),
    projectId: projectId || undefined,
    cwd: folder,
    providerId: asString(body.providerId) || undefined,
  };
  return { request, worktree };
}
