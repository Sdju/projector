import { computed, getCurrentScope, onScopeDispose } from "vue";
import type { AgentJobView } from "../../../../agent-core/index.ts";
import { useJobsFeed } from "./jobs-feed.ts";

/**
 * The background jobs of a project as they change. The page's shared feed holds the lists, which
 * the server updates over the event stream; this watcher only filters them by project and reports
 * what changed.
 */
export function useProjectJobs(
  projectId: string,
  onChange?: (job: AgentJobView, before?: AgentJobView) => void,
) {
  const feed = useJobsFeed();
  const previous = new Map<string, AgentJobView>();
  const jobs = computed(() => feed.jobs.value.filter((job) => job.projectId === projectId));

  const stop = feed.onUpdate(({ jobs: next }) => {
    // A hidden page has nobody to answer or continue: compare when it is shown again.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const own = next.filter((job) => job.projectId === projectId);
    for (const job of own) {
      const before = previous.get(job.id);
      if (!before) onChange?.(job);
      else if (before.status !== job.status) onChange?.(job, before);
    }
    previous.clear();
    for (const job of own) previous.set(job.id, job);
  });
  if (getCurrentScope()) onScopeDispose(stop);

  async function refresh(): Promise<void> {
    await feed.refresh();
  }

  return { jobs, error: feed.error, refresh };
}
