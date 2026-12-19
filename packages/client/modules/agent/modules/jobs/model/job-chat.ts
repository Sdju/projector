import { useIdeCommands } from "../../../../ide/index.ts";
import { useProjectJobs } from "./project-jobs.ts";

/**
 * What a chat does with the background jobs of its project: shows them and opens their tabs.
 * Continuing the originating chat after a job finishes is handled on the server.
 */
export function useJobChat(projectId: string) {
  const api = useIdeCommands().api;
  const { jobs, refresh } = useProjectJobs(projectId);

  function open(id: string): void {
    void api
      ?.executeCommand(
        "ide.workbench.agent.job.open",
        { job: id },
        {
          scope: `editor:${projectId}`,
        },
      )
      .catch(() => undefined);
  }

  return { jobs, refresh, open };
}
