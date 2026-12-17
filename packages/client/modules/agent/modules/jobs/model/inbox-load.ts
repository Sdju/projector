import {
  deviceApiUrl,
  fetchJobs,
  fetchRunsFeed,
  type AgentJobView,
} from "../../../../agent-core/index.ts";
import type { BotItem } from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  FINISHED_TTL_MS,
  inboxBotItem,
  inboxJobItem,
  mergeRunItems,
  type InboxItem,
  type InboxProject,
  type InboxSource,
} from "./inbox-view.ts";
import { feedItems, feedJobs, feedRecentRuns, feedRuns } from "./jobs-feed.ts";

const PROJECT_TTL_MS = 30_000;

async function json<T>(base: string | undefined, path: string): Promise<T> {
  const response = await fetch(deviceApiUrl(base, path), {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Запрос не удался (${response.status})`);
  return data;
}

const projectCache = new Map<string, { at: number; projects: InboxProject[] }>();

export async function projectsOf(source: InboxSource, fresh: boolean): Promise<InboxProject[]> {
  const cached = projectCache.get(source.id);
  if (!fresh && cached && Date.now() - cached.at < PROJECT_TTL_MS) return cached.projects;
  try {
    const data = await json<{ projects: InboxProject[] }>(
      source.base || undefined,
      "/api/projects",
    );
    const projects = (data.projects ?? []).map(({ id, name, path }) => ({ id, name, path }));
    projectCache.set(source.id, { at: Date.now(), projects });
    return projects;
  } catch {
    return cached?.projects ?? [];
  }
}

const finishedRecently = (job: AgentJobView) =>
  Date.now() - (job.endedAt ?? job.createdAt) < FINISHED_TTL_MS;

/** Running work and open requests stay; old errors and answers are history, not an alert. */
const inboxRelevant = (job: AgentJobView) =>
  job.status === "running" ||
  job.status === "queued" ||
  job.status === "needs-user" ||
  job.pending.length > 0 ||
  finishedRecently(job);

const inboxItemRelevant = (item: BotItem) =>
  item.status === "planned" ||
  item.status === "working" ||
  item.status === "waiting" ||
  item.status === "needs-user" ||
  Date.now() - (item.finishedAt ?? item.updatedAt) < FINISHED_TTL_MS;

export async function loadSource(source: InboxSource, fresh: boolean): Promise<InboxItem[]> {
  const base = source.base || undefined;
  const signal = AbortSignal.timeout(10_000);
  const [jobs, runsFeed, projects] = await Promise.all([
    fetchJobs(undefined, base, signal),
    fetchRunsFeed(base, signal),
    projectsOf(source, fresh),
  ]);
  return [
    ...jobs.filter(inboxRelevant).map((job) => inboxJobItem(source, job, projects)),
    ...mergeRunItems(source, runsFeed.runs, runsFeed.recent, projects),
    ...(runsFeed.items ?? [])
      .filter(inboxItemRelevant)
      .map((item) => inboxBotItem(source, item, projects)),
  ];
}

/** Jobs and runs of this server come from the shared feed, which the server keeps up to date. */
export function localItems(source: InboxSource, projects: readonly InboxProject[]): InboxItem[] {
  return [
    ...feedJobs.value.filter(inboxRelevant).map((job) => inboxJobItem(source, job, projects)),
    ...mergeRunItems(source, feedRuns.value, feedRecentRuns.value, projects),
    ...feedItems.value
      .filter(inboxItemRelevant)
      .map((item) => inboxBotItem(source, item, projects)),
  ];
}
