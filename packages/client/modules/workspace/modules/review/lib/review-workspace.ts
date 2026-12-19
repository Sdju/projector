import type { WorkspaceCapability } from "../../../../workspace-api/index.ts";
import { registerReviewCommands } from "./review-commands.ts";
import { useReviewSession } from "./review-session.ts";

/** Starts the review session of a workspace and registers `ide.review.*` on its editor scope. */
export function connectReviewWorkspace(options: {
  projectId: string;
  register: (
    id: string,
    title: string,
    run: (args?: unknown) => unknown,
    enabled: (args?: unknown) => boolean,
    requires?: WorkspaceCapability,
    meta?: {
      description?: string;
      arguments?: Record<string, string>;
      palette?: boolean;
    },
  ) => unknown;
  run: (id: string, args?: unknown) => Promise<unknown>;
  openTab: (
    type: string,
    params?: Record<string, unknown>,
    options?: { preview?: boolean },
  ) => unknown;
  openFile: (path: string, from: number, to: number, staged?: boolean) => unknown;
}) {
  const openReviewTab = () => {
    options.openTab("review");
  };
  const review = useReviewSession(() => options.projectId, {
    openTab: () => void options.run("ide.review.open"),
    sendToChat: () => options.run("ide.review.toChat"),
    openJob: (jobId) => void options.openTab("agent-job", { job: jobId }, { preview: false }),
    openWorkflowRun: (runId, title) =>
      void options.openTab(
        "workflow-run",
        { runId, ...(title ? { title } : {}) },
        { preview: false },
      ),
    openWorkflowSlots: () => void options.openTab("workflow-slots", undefined, { preview: false }),
  });
  registerReviewCommands({ ...options, openTab: openReviewTab, review });
  return review;
}
