import type {
  GitBranches,
  GitCommitMessage,
  GitCommitResult,
  GitOverview,
  GitSync,
  GitSyncAction,
  ReviewDiffOutput,
  ReviewDiffStartInput,
} from "@ai-projector/core/modules/workspace/index.ts";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";
import type { WorkspaceProfile } from "./profile.ts";

const READONLY = "Проект открыт только для чтения";

export function createGitWriters(profileOf: (projectId: string) => WorkspaceProfile) {
  function write(projectId: string) {
    const provider = profileOf(projectId).providers.git;
    if (!provider?.write) throw new Error(READONLY);
    return provider.write.bind(provider);
  }
  return {
    initializeWorkspaceGit: async (projectId: string): Promise<GitOverview> =>
      (await write(projectId)(
        "git",
        { action: "init" },
        "Не удалось инициализировать репозиторий",
      )) as GitOverview,
    mutateWorkspaceGit: async (
      projectId: string,
      action: string,
      path: string | string[],
    ): Promise<GitOverview> =>
      (await write(projectId)(
        "git",
        { action, ...(Array.isArray(path) ? { paths: path } : { path }) },
        "Не удалось выполнить действие Git",
      )) as GitOverview,
    mutateWorkspaceBranch: async (
      projectId: string,
      action: string,
      input: {
        name?: string;
        newName?: string;
        from?: string;
        checkout?: boolean;
        force?: boolean;
      },
    ): Promise<GitBranches> =>
      (await write(projectId)(
        "branch",
        { action, ...input },
        "Не удалось выполнить действие с веткой",
      )) as GitBranches,
    mutateWorkspaceSync: async (
      projectId: string,
      action: GitSyncAction,
      name?: string,
    ): Promise<GitSync> =>
      (await write(projectId)(
        "sync",
        { action, ...(name ? { name } : {}) },
        "Не удалось синхронизировать репозиторий",
      )) as GitSync,
    commitWorkspaceGit: async (
      projectId: string,
      input: { message: string; stageAll?: boolean; amend?: boolean },
    ): Promise<GitCommitResult> =>
      (await write(projectId)("commit", input, "Не удалось создать коммит")) as GitCommitResult,
    generateWorkspaceCommitMessage: async (
      projectId: string,
      input: { stageAll?: boolean } = {},
    ): Promise<GitCommitMessage> =>
      (await write(projectId)(
        "commit-message",
        input,
        "Не удалось сгенерировать сообщение коммита",
      )) as GitCommitMessage,
    startWorkspaceReview: async (
      projectId: string,
      input: ReviewDiffStartInput = {},
    ): Promise<{ run: WorkflowRun } & Partial<ReviewDiffOutput>> =>
      (await write(projectId)("review", input, "Не удалось запустить ревью изменений")) as {
        run: WorkflowRun;
      } & Partial<ReviewDiffOutput>,
  };
}
