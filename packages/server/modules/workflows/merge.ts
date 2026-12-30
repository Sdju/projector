import type { MergePolicy, MergeResult } from "../agent/index.ts";
import { mergeWorkflow } from "./builtin-merge.ts";
import { runWorkflowAndWait } from "./runner.ts";
import { readSlotOverrides } from "./store.ts";

type Pending = { runId: string; projectId: string; worktreeId: string };

// Keep the caller's worktree lock until the run settles, even after HTTP 202.
export async function withMergeWorkflow<T>(
  start: (policy: MergePolicy) => Promise<T>,
  interactive: boolean,
) {
  const slot = "git.mergeWorktree";
  const workflowId = (await readSlotOverrides())[slot] ?? mergeWorkflow.id;
  const builtin = workflowId === mergeWorkflow.id;
  return new Promise<T | Pending>((resolve, reject) => {
    start({
      builtin,
      async run(projectId, cwd, input, apply) {
        if (!interactive && (input.conflicts.length || input.resumed))
          throw new Error("Конфликт, проект не изменён: " + input.conflicts.join(", "));
        const controller = new AbortController();
        const { output } = await runWorkflowAndWait<MergeResult>({
          projectId,
          cwd,
          input,
          slot,
          workflowId,
          useDefaults: false,
          signal: controller.signal,
          onStatusChange(status) {
            if (status === "needs-user" && !interactive) queueMicrotask(() => controller.abort());
          },
          async finalize(ctx, output) {
            const result = output as { status?: string; message?: string; report?: string } | null;
            if (result?.status !== "ready")
              throw new Error(result?.message || "Workflow не разрешил слияние");
            return apply(ctx, builtin ? result.report : undefined);
          },
          onStarted(runId) {
            if (interactive && (!builtin || input.resumed || input.conflicts.length))
              resolve({ runId, projectId, worktreeId: input.worktreeId });
          },
        });
        return output;
      },
    }).then(resolve, reject);
  });
}
