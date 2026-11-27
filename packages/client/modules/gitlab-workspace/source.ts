import { deviceUrl } from "../../common/utilities/device-url.ts";
import type { GitlabEntry, GitlabRepository } from "@ai-projector/core/modules/gitlab/index.ts";
import {
  connectionFilesProvider,
  createLocalWorkspaceProfile,
  inboxTab,
  numberedReadProvider,
  readonlyFileContent,
  readonlyWorkspaceFeatures,
  singletonTab,
  snapshotGitProvider,
  snapshotPathSearch,
  snapshotTreePage,
  workspaceUtility,
  WORKSPACE_ACTION_UNAVAILABLE,
  type WorkspaceParams,
  type WorkspaceProfile,
  type WorkspaceReadAction,
} from "../workspace-api/index.ts";
import { formatProjectRef } from "../project/index.ts";
import {
  readFile,
  readGit,
  readIssue,
  readIssues,
  readJob,
  readMergeRequest,
  readMergeRequestDiff,
  readMergeRequestFiles,
  readMergeRequests,
  readPipeline,
  readPipelines,
  readRelease,
  readReleases,
  readRepository,
  readTree,
  searchSnapshots,
} from "./client.ts";
import { releaseProvider } from "./releases.ts";
import { issueTab, jobTab, pipelineTab, pullTab, releaseTab } from "./tabs.ts";

const integrationTab = singletonTab(
  "gitlab-integration",
  "gitlab:integration",
  "GitLab",
  "Подключение к GitLab",
);

/** Authentication has its own empty workspace and never falls back to local files. */
export function createGitlabConnectionProfile(instance: string, path: string): WorkspaceProfile {
  return {
    id: "gitlab-connection",
    layout: "editor",
    tabs: [integrationTab],
    features: readonlyWorkspaceFeatures,
    providers: {
      files: connectionFilesProvider(
        () => formatProjectRef({ kind: "gitlab", instance, path }),
        "Подключите GitLab, чтобы открыть файлы",
      ),
    },
  };
}

const repositoryTab = singletonTab(
  "repository",
  "gitlab:repository",
  "О проекте",
  "Информация о проекте GitLab",
);

/** Merge requests add changed-file reads to the numbered resource contract. */
function mergeRequestProvider(repository: string, api: GitlabWorkspaceApi = defaultApi) {
  const base = numberedReadProvider(
    "pulls",
    "pull",
    "merge request",
    repository,
    api.readMergeRequests ?? readMergeRequests,
    api.readMergeRequest ?? readMergeRequest,
  );
  return {
    read(action: WorkspaceReadAction, params: WorkspaceParams, signal?: AbortSignal) {
      if (action !== "pull-files" && action !== "pull-diff")
        return base.read(action, params, signal);
      const number = Number(params.number);
      if (!Number.isInteger(number) || number <= 0) throw new Error("Укажите номер merge request");
      if (action === "pull-files")
        return (api.readMergeRequestFiles ?? readMergeRequestFiles)(repository, number, signal);
      const path = params.path || "";
      if (!path) throw new Error("Укажите путь файла merge request");
      return (api.readMergeRequestDiff ?? readMergeRequestDiff)(
        repository,
        number,
        path,
        signal,
        params.head,
        params.base,
      );
    },
  };
}

export interface GitlabWorkspaceApi {
  readRepository: typeof readRepository;
  readTree: typeof readTree;
  readFile: typeof readFile;
  readGit?: typeof readGit;
  readIssues?: typeof readIssues;
  readIssue?: typeof readIssue;
  readMergeRequests?: typeof readMergeRequests;
  readMergeRequest?: typeof readMergeRequest;
  readMergeRequestFiles?: typeof readMergeRequestFiles;
  readMergeRequestDiff?: typeof readMergeRequestDiff;
  readPipelines?: typeof readPipelines;
  readPipeline?: typeof readPipeline;
  readJob?: typeof readJob;
  readReleases?: typeof readReleases;
  readRelease?: typeof readRelease;
  searchSnapshots?: typeof searchSnapshots;
}

const defaultApi: GitlabWorkspaceApi = {
  readRepository,
  readTree,
  readFile,
  readGit,
  readIssues,
  readIssue,
  readMergeRequests,
  readMergeRequest,
  readMergeRequestFiles,
  readMergeRequestDiff,
  readPipelines,
  readPipeline,
  readJob,
  readReleases,
  readRelease,
  searchSnapshots,
};

/** Pipelines, a pipeline with its jobs, and one job with its trace. */
function pipelineProvider(
  repository: string,
  api: GitlabWorkspaceApi = defaultApi,
): {
  read(action: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown>;
} {
  return {
    read(action, params, signal) {
      if (action === "pipelines")
        return (api.readPipelines ?? readPipelines)(repository, params, signal);
      if (action !== "pipeline" && action !== "job") throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
      const id = Number(params.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Укажите номер записи CI");
      if (action === "pipeline") return (api.readPipeline ?? readPipeline)(repository, id, signal);
      return (api.readJob ?? readJob)(repository, id, signal);
    },
  };
}

/**
 * Local project whose `origin` points at GitLab: files, Git and search stay local; GitLab adds
 * issues, merge requests, pipelines and the project info tab.
 */
export function createGitlabEnabledLocalProfile(
  projectId: string,
  instance: string,
  path: string,
): WorkspaceProfile {
  const repository = `${instance}/${path}`;
  const local = createLocalWorkspaceProfile(projectId);
  const issues = numberedReadProvider(
    "issues",
    "issue",
    "issue",
    repository,
    readIssues,
    readIssue,
  );
  const pulls = mergeRequestProvider(repository);
  return {
    ...local,
    id: "local-gitlab",
    sidebar: [
      ...(local.sidebar ?? []),
      { id: "issues", title: "Issues" },
      { id: "merge-requests", title: "Merge requests" },
      { id: "pipelines", title: "Pipelines", requires: "pipelines" },
      { id: "releases", title: "Releases", requires: "releases" },
    ],
    tabs: [
      ...(local.tabs ?? []),
      repositoryTab,
      issueTab,
      pullTab,
      pipelineTab,
      jobTab,
      releaseTab,
    ],
    providers: {
      ...local.providers,
      issues,
      pulls,
      pipelines: pipelineProvider(repository),
      releases: releaseProvider(repository),
    },
  };
}

/**
 * GitLab adapts to the same provider contracts as a local workspace; it owns no UI. The snapshot
 * is pinned to a commit, so tree and file reads never walk the repository hierarchy themselves.
 */
export function createGitlabWorkspaceProfile(
  repository: string,
  instance: string,
  path: string,
  initial: GitlabRepository,
  ref: string,
  changed: (metadata: GitlabRepository) => void,
  api: GitlabWorkspaceApi = defaultApi,
): WorkspaceProfile {
  let metadata = initial;
  const directories = new Map<string, Promise<GitlabEntry[]>>();
  async function directory(
    commit: string,
    folder: string,
    signal?: AbortSignal,
  ): Promise<GitlabEntry[]> {
    if (!commit) return [];
    if (folder && folder.split("/").some((part) => !part || part === "." || part === ".."))
      throw new Error("Неверный путь папки");
    const key = `${commit}:${folder}`;
    const cached = directories.get(key);
    if (cached) return cached;
    const pending = (async () => {
      const data = await api.readTree(repository, commit, folder, signal);
      if (data.truncated) throw new Error("GitLab вернул неполный список этой папки");
      return data.entries;
    })();
    directories.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      directories.delete(key);
      throw error;
    }
  }
  const git: WorkspaceProfile["providers"]["git"] = snapshotGitProvider({
    repository,
    snapshot: () => metadata,
    readGit: api.readGit ?? readGit,
  });
  const searchPaths = snapshotPathSearch(async (commit) => {
    const { entries, truncated } = await api.readTree(repository, commit, "", undefined, true);
    return {
      paths: entries
        .filter((entry) => entry.type !== "commit")
        .map((entry) => ({
          path: entry.path,
          directory: entry.type === "tree",
          ...(entry.mode === "100755" && { executable: true }),
        })),
      truncated,
    };
  });
  const files: WorkspaceProfile["providers"]["files"] = {
    currentRevision: () => metadata.commit,
    snapshots: true,
    compare: true,
    async refresh() {
      const next = await api.readRepository(repository, ref);
      directories.clear();
      metadata = next;
      changed(next);
    },
    assetUrl(file) {
      return deviceUrl(
        `/api/integrations/gitlab/browse/asset?${new URLSearchParams({
          repository,
          sha: metadata.commit,
          path: file,
        })}`,
      );
    },
    scopeAssetUrl(scope, file) {
      return scope.kind === "commit"
        ? deviceUrl(
            `/api/integrations/gitlab/browse/asset?${new URLSearchParams({
              repository,
              sha: scope.rev,
              path: file,
            })}`,
          )
        : "";
    },
    async read(action, params, signal) {
      const snapshot = metadata;
      const commit = params.rev || snapshot.commit;
      const folder = params.path || "";
      if (action === "root") return { root: formatProjectRef({ kind: "gitlab", instance, path }) };
      if (action === "changes" || action === "compare-file") {
        const name = action === "changes" ? "compare-changes" : "compare-file";
        return (api.readGit ?? readGit)(name, { ...params, repository }, signal);
      }
      if (action === "tree")
        return snapshotTreePage(await directory(commit, folder, signal), folder, params);
      if (action === "paths") return searchPaths(commit, params, signal);
      if (action !== "file") throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
      if (
        !folder ||
        folder.includes("\\") ||
        folder.includes("\0") ||
        folder.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw new Error("Неверный путь файла");
      const file = await api.readFile(repository, commit, folder, signal);
      return readonlyFileContent(folder, file);
    },
  };
  const issues = numberedReadProvider(
    "issues",
    "issue",
    "issue",
    repository,
    api.readIssues ?? readIssues,
    api.readIssue ?? readIssue,
  );
  const pulls = mergeRequestProvider(repository, api);
  const search: WorkspaceProfile["providers"]["search"] = {
    read(action, params, signal) {
      if (action !== "search") throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
      return (api.searchSnapshots ?? searchSnapshots)(repository, params, signal);
    },
  };
  return {
    id: "gitlab",
    layout: "editor",
    utility: workspaceUtility,
    sidebar: [
      { id: "issues", title: "Issues" },
      { id: "merge-requests", title: "Merge requests" },
      { id: "pipelines", title: "Pipelines", requires: "pipelines" },
      { id: "releases", title: "Releases", requires: "releases" },
    ],
    tabs: [
      inboxTab,
      integrationTab,
      repositoryTab,
      issueTab,
      pullTab,
      pipelineTab,
      jobTab,
      releaseTab,
    ],
    features: readonlyWorkspaceFeatures,
    providers: {
      files,
      git,
      search,
      issues,
      pulls,
      pipelines: pipelineProvider(repository, api),
      releases: releaseProvider(repository, api),
    },
  };
}
