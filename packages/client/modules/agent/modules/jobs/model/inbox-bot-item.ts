import type { BotItem, BotItemStatus } from "@ai-projector/core/modules/agent-bot/index.ts";
import type { AgentJobStatus } from "../../../../agent-core/index.ts";
import type { InboxCategory, InboxItem, InboxProject, InboxSource } from "./inbox-types.ts";

const ITEM_STATUS: Record<BotItemStatus, AgentJobStatus> = {
  planned: "queued",
  working: "running",
  waiting: "running",
  "needs-user": "needs-user",
  done: "done",
  canceled: "stopped",
};

export function inboxBotItem(
  source: InboxSource,
  item: BotItem,
  projects: readonly InboxProject[] = [],
): InboxItem {
  // A universal bot's Home Chat opens as a tab of any project's workspace.
  const project = item.projectId ? projectOf(projects, item.projectId) : projects[0];
  const status = ITEM_STATUS[item.status];
  const category: InboxCategory =
    item.status === "needs-user"
      ? "attention"
      : item.status === "done" || item.status === "canceled"
        ? "finished"
        : "working";
  return {
    key: `${source.id}|item|${item.id}`,
    kind: "item",
    id: item.id,
    botId: item.botId,
    item,
    sourceId: source.id,
    sourceName: source.name,
    sourceBase: source.base,
    projectId: item.projectId,
    projectPath: project?.path,
    projectName: item.projectId ? (project?.name ?? item.projectId) : "Универсальный бот",
    backend: "projector",
    agent: item.botName || "Бот",
    topic: item.title,
    status,
    category,
    pending: [],
    createdAt: item.createdAt,
    startedAt: item.status === "planned" ? undefined : item.createdAt,
    endedAt: item.finishedAt ?? undefined,
  };
}

const projectOf = (projects: readonly InboxProject[], projectId: string) =>
  projects.find((project) => project.id === projectId);
