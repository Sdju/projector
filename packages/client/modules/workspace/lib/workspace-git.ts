import { watch } from "vue";
import { onAgentTurnEnd } from "../../agent-core/index.ts";
import { useGitBranches, useGitHistory, useGitOverview } from "../modules/git/index.ts";
import type { useGitChangeSync } from "./git-change-sync.ts";

/** Git-состояние рабочей области: обзор, история, ветки и обновление после хода агента. */
export function useWorkspaceGit(options: { projectId: () => string; enabled: boolean }) {
  const overview = useGitOverview(options.projectId);
  const history = useGitHistory(options.projectId);
  const branches = useGitBranches(options.projectId);
  const load = () => (options.enabled ? overview.load() : Promise.resolve());
  const reset = () => {
    overview.reset();
    history.reset();
    branches.reset();
  };
  if (options.enabled)
    watch(
      options.projectId,
      (id, _, onCleanup) => {
        /** An answer of the agent may leave edits and commits: the Git panel reads them again. */
        onCleanup(onAgentTurnEnd(id, () => void load()));
      },
      { immediate: true },
    );
  return { overview, history, branches, load, reset };
}

export type WorkspaceGit = ReturnType<typeof useWorkspaceGit>;
export type WorkspaceGitView = WorkspaceGit & { sync: ReturnType<typeof useGitChangeSync> };
