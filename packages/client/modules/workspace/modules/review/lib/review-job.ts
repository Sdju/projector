import { startJob, type AgentJobView, type StartJobOptions } from "../../../../agent-core/index.ts";
import {
  clientAgentByBackend,
  clientAgentOf,
  clientAgents,
} from "../../../../agents-integration/catalog/index.ts";
import { loadChatRoles, type ChatRoleListItem } from "../../../../agent-roles/index.ts";
import { roleDisplayName } from "@ai-projector/core/modules/agent-role/index.ts";
import { formatReviewMessage } from "./review-message.ts";
import type { ReviewComment } from "./review-storage.ts";

/** An executor a review batch can be sent to as a background job. */
export interface ReviewJobExecutor {
  /** `agent` starts an external backend directly; `role` uses a chat role snapshot. */
  kind: "agent" | "role";
  id: string;
  title: string;
  hint: string;
  /** Backend the job starts with: the agent itself or the role's agent. */
  backend: string;
}

/** Explicit executor arguments of `ide.review.toJob`. */
export interface ReviewJobArgs {
  agent?: string;
  role?: string;
  isolate?: boolean;
}

/** External agents that can run as background jobs, in catalog order. */
export function reviewAgentExecutors(): ReviewJobExecutor[] {
  return clientAgents()
    .filter((agent) => !agent.builtin)
    .map((agent) => ({
      kind: "agent" as const,
      id: agent.backend,
      title: agent.title,
      hint: agent.caption,
      backend: agent.backend,
    }));
}

function roleLabel(role: ChatRoleListItem) {
  return roleDisplayName(role);
}

function roleExecutor(role: ChatRoleListItem): ReviewJobExecutor | undefined {
  if (role.kind !== "chat" || role.isolate === true) return undefined;
  const agent = clientAgentByBackend(role.agent);
  // Without a router the role belongs to one backend; a built-in backend has no background jobs.
  if (!role.routerId && (!agent || agent.builtin)) return undefined;
  return {
    kind: "role",
    id: role.id,
    title: roleLabel(role),
    hint: agent ? `${role.name} · ${agent.title}` : role.name,
    backend: role.agent,
  };
}

/**
 * Chat roles that can work in the current project folder. Roles with an isolated copy are
 * omitted: that copy starts from HEAD and does not contain the uncommitted review remarks.
 */
export async function loadReviewRoleExecutors(projectId: string): Promise<ReviewJobExecutor[]> {
  const roles = await loadChatRoles(projectId);
  return roles.flatMap((role) => {
    const executor = roleExecutor(role);
    return executor ? [executor] : [];
  });
}

/** All executors the review job dialog offers: external agents and non-isolated roles. */
export async function loadReviewJobExecutors(projectId: string): Promise<ReviewJobExecutor[]> {
  return [...reviewAgentExecutors(), ...(await loadReviewRoleExecutors(projectId))];
}

function textArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${key} должен быть строкой`);
  return value.trim() || undefined;
}

/** Rejects launching review remarks in an isolated copy: it starts from HEAD without local edits. */
export function assertReviewJobIsolate(args: Record<string, unknown>) {
  if (args.isolate === undefined) return;
  if (typeof args.isolate !== "boolean") throw new Error("isolate должен быть boolean");
  if (args.isolate)
    throw new Error(
      "Замечания ревью относятся к текущим правкам: изолированная копия от HEAD их не содержит. Запускайте задание в текущей папке (isolate: false)",
    );
}

/** Validates explicit executor arguments and resolves the agent or role the job will use. */
export async function resolveReviewJobExecutor(
  projectId: string,
  args: Record<string, unknown>,
): Promise<ReviewJobExecutor> {
  assertReviewJobIsolate(args);
  const roleId = textArg(args, "role");
  const agentArg = textArg(args, "agent");
  if (!roleId && !agentArg) throw new Error("Укажите исполнителя: agent или role");

  if (roleId) {
    const roles = await loadChatRoles(projectId);
    const role = roles.find((item) => item.id === roleId);
    if (!role) throw new Error(`Неизвестная chat-роль: ${roleId}`);
    if (role.isolate === true) {
      throw new Error(
        `Роль «${roleLabel(role)}» работает в изолированной копии от HEAD: она не увидит незакоммиченные замечания ревью. Выберите роль без изоляции`,
      );
    }
    const named = clientAgentByBackend(role.agent);
    if (!role.routerId && (!named || named.builtin)) {
      throw new Error(`Роль «${roleLabel(role)}» указывает на агента без фоновых заданий`);
    }
    if (!role.routerId && agentArg) {
      const lower = agentArg.toLowerCase();
      const agent = clientAgentByBackend(lower) ?? clientAgentOf(lower);
      if (agent && agent.backend !== role.agent) {
        const owner = named?.title ?? role.agent;
        throw new Error(`Роль «${roleLabel(role)}» принадлежит агенту ${owner}`);
      }
    }
    return {
      kind: "role",
      id: role.id,
      title: roleLabel(role),
      hint: named ? `${role.name} · ${named.title}` : role.name,
      backend: role.agent,
    };
  }

  const lower = agentArg!.toLowerCase();
  const agent = clientAgentByBackend(lower) ?? clientAgentOf(lower);
  if (!agent || agent.builtin) {
    const names = reviewAgentExecutors().map((item) => item.id);
    throw new Error(`Укажите внешнего агента: ${names.join(", ")}`);
  }
  return {
    kind: "agent",
    id: agent.backend,
    title: agent.title,
    hint: agent.caption,
    backend: agent.backend,
  };
}

/** Stable key of one selection and remark batch, used to prevent duplicate launch clicks. */
export function reviewJobKey(comments: readonly ReviewComment[], executor: ReviewJobExecutor) {
  return `${executor.kind}:${executor.id}\n${formatReviewMessage(comments)}`;
}

/** The job task is the same user message the review chat draft puts into the composer. */
export function reviewJobTask(comments: readonly ReviewComment[]) {
  return formatReviewMessage(comments);
}

/** Starts a background job in the current project folder, never in an isolated copy. */
export async function startReviewJob(
  projectId: string,
  executor: ReviewJobExecutor,
  comments: readonly ReviewComment[],
): Promise<AgentJobView> {
  const options: StartJobOptions = {
    projectId,
    backend: executor.backend,
    ...(executor.kind === "role" ? { role: executor.id } : {}),
    task: reviewJobTask(comments),
    isolate: false,
  };
  return startJob(options);
}
