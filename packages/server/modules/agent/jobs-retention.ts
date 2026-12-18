import { readHotState, setHotState } from "../hot-state/index.ts";
import { isFinished, live } from "./jobs-live.ts";
import { JOB_RETAIN_MS, jobIds, loadJob, removeJobFiles } from "./jobs-store.ts";

const JOB_PRUNE_INTERVAL_MS = 60 * 60 * 1000;

/** Removes finished job files once their retention has passed. */
export async function pruneFinishedJobs(now = Date.now()): Promise<void> {
  for (const id of await jobIds()) {
    if (live.has(id)) continue;
    const job = await loadJob(id);
    if (!job || live.has(id) || !isFinished(job.status)) continue;
    if (now - (job.endedAt ?? job.createdAt) <= JOB_RETAIN_MS) continue;
    await removeJobFiles(id).catch(() => {});
  }
}

/** Starts the hourly finished-job retention sweep once per server process. */
export function startJobRetention(): void {
  if (readHotState<ReturnType<typeof setInterval>>("projectorAgentJobRetention") !== undefined)
    return;
  const timer = setInterval(() => void pruneFinishedJobs().catch(() => {}), JOB_PRUNE_INTERVAL_MS);
  timer.unref();
  setHotState("projectorAgentJobRetention", timer);
}
