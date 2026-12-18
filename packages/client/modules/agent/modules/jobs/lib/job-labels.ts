import type { AgentJobStatus, AgentJobView } from "../../../../agent-core/index.ts";
import { clientAgentByBackend } from "../../../../agents-integration/catalog/index.ts";
import { formatElapsed } from "../../../../agent-core/index.ts";

export const jobStatusLabel: Record<AgentJobStatus, string> = {
  queued: "Запускается",
  running: "Работает",
  "needs-user": "Ждёт вас",
  done: "Готово",
  error: "Ошибка",
  stopped: "Остановлено",
};

/** The terminal program whose chat tab (`ide.workbench.<program>.open`) holds this backend. */
export function jobChatTab(backend: string): string | undefined {
  const agent = clientAgentByBackend(backend);
  return agent && !agent.builtin ? agent.program : undefined;
}

export function jobDuration(
  start: number | undefined,
  end: number | undefined,
  now = Date.now(),
): string {
  if (!start) return "";
  return formatElapsed((end ?? now) - start);
}

/** A compact local date and time for a finished job or a cleared copy. */
export function jobTime(at?: number): string {
  if (!at) return "";
  return new Date(at).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function jobEndedLabel(endedAt?: number): string {
  const at = jobTime(endedAt);
  return at ? `завершено ${at}` : "";
}

export function jobCopyClearedLabel(
  job: Pick<
    AgentJobView,
    "worktreeCleared" | "worktreeClearedAt" | "worktreeClearedBranch" | "worktreeTransferredTo"
  >,
): string {
  if (!job.worktreeCleared && !job.worktreeClearedAt) return "";
  const branch = job.worktreeClearedBranch ? ` ${job.worktreeClearedBranch}` : "";
  const at = jobTime(job.worktreeClearedAt);
  const action = job.worktreeTransferredTo
    ? `передана заданию ${job.worktreeTransferredTo}`
    : "очищена";
  return `копия${branch} ${action}${at ? ` ${at}` : ""}`;
}
