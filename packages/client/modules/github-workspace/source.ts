import { deviceUrl } from "../../common/utilities/device-url.ts";
import type { GithubRepository, GithubEntry } from "@ai-projector/core/modules/github/index.ts";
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
  type WorkspaceProfile,
} from "../workspace-api/index.ts";
import { formatProjectRef } from "../project/index.ts";
import {
  readIssue,
  readDiscussion,
  readDiscussions,
  readIssues,
  readJob,
  readPipeline,
  readPipelines,
  readPull,
  readPulls,
  readRepository,
  readTree,
  readFile,
  readGit,
  readReleases,
  readRelease,
} from "./client.ts";
import { pipelineProvider } from "./pipelines.ts";
import { releaseProvider } from "./releases.ts";
import { discussionTab, issueTab, jobTab, pipelineTab, pullTab, releaseTab } from "./tabs.ts";

const connectionTab = singletonTab(
  "github-integration",
  "github:integration",
  "GitHub",
  "Подключение к GitHub",
);

/** Authentication has its own empty workspace and never falls back to local files. */
export function createGithubConnectionProfile(repository: string): WorkspaceProfile {
  return {
    id: "github-connection",
    layout: "editor",
    tabs: [connectionTab],
    features: readonlyWorkspaceFeatures,
    providers: {
      files: connectionFilesProvider(
        () => formatProjectRef({ kind: "github", repository }),
        "Подключите GitHub, чтобы открыть файлы",
      ),
    },
  };
}

/**
 * Local project whose `origin` points at GitHub: files, Git and search stay local (the tree and
 * editing are unchanged); GitHub adds issues and the repository info tab.
 */
export function createGithubEnabledLocalProfile(
  projectId: string,
  repository: string,
): WorkspaceProfile {
  const local = createLocalWorkspaceProfile(projectId);
  const issues = numberedReadProvider(
    "issues",
    "issue",
    "issue",
    repository,
    readIssues,
    readIssue,
  );
  const pulls = numberedReadProvider(
    "pulls",
    "pull",
    "pull request",
    repository,
    readPulls,
    readPull,
  );
  const discussions = numberedReadProvider(
    "discussions",
    "discussion",
    "обсуждения",
    repository,
    readDiscussions,
    readDiscussion,
  );
  return {
    ...local,
    id: "local-github",
    sidebar: [
      ...(local.sidebar ?? []),
      { id: "issues", title: "Issues" },
      { id: "pulls", title: "Pull requests" },
      { id: "discussions", title: "Discussions" },
      { id: "pipelines", title: "Pipelines", requires: "pipelines" },
      { id: "releases", title: "Releases", requires: "releases" },
    ],
    tabs: [
      ...(local.tabs ?? []),
      singletonTab(
        "repository",
        "github:repository",
        "О репозитории",
        "Информация о репозитории GitHub",
      ),
      issueTab,
      pullTab,
      discussionTab,
      pipelineTab,
      jobTab,
      releaseTab,
    ],
    providers: {
      ...local.providers,
      issues,
      pulls,
      discussions,
      pipelines: pipelineProvider(repository),
      releases: releaseProvider(repository),
    },
  };
}

/** GitHub adapts to the same provider contracts as a local workspace; it owns no UI. */
export function createGithubWorkspaceProfile(
  repository: string,
  initial: GithubRepository,
  ref: string,
  changed: (metadata: GithubRepository) => void,
  api: {
    readRepository: typeof readRepository;
    readTree: typeof readTree;
    readFile: typeof readFile;
    readGit?: typeof readGit;
    readIssues?: typeof readIssues;
    readIssue?: typeof readIssue;
    readPulls?: typeof readPulls;
    readPull?: typeof readPull;
    readDiscussions?: typeof readDiscussions;
    readDiscussion?: typeof readDiscussion;
    readPipelines?: typeof readPipelines;
    readPipeline?: typeof readPipeline;
    readJob?: typeof readJob;
    readReleases?: typeof readReleases;
    readRelease?: typeof readRelease;
  } = {
    readRepository,
    readTree,
    readFile,
    readGit,
    readIssues,
    readIssue,
    readPulls,
    readPull,
    readDiscussions,
    readDiscussion,
    readPipelines,
    readPipeline,
    readJob,
    readReleases,
    readRelease,
  },
): WorkspaceProfile {
  let metadata = initial;
  const directories = new Map<string, Promise<GithubEntry[]>>();
  const snapshots = new Map<string, Promise<GithubRepository>>();
  /** A commit is immutable, so its tree is resolved once and kept even when the live ref moves. */
  function snapshotAt(rev: string) {
    if (rev === metadata.commit) return Promise.resolve(metadata);
    let pending = snapshots.get(rev);
    if (!pending) {
      pending = api.readRepository(repository, rev);
      snapshots.set(rev, pending);
      pending.catch(() => snapshots.delete(rev));
    }
    return pending;
  }
  async function directory(
    snapshot: GithubRepository,
    path: string,
    signal?: AbortSignal,
  ): Promise<GithubEntry[]> {
    if (snapshot.empty) return [];
    if (path && path.split("/").some((part) => !part || part === "." || part === ".."))
      throw new Error("Неверный путь папки");
    const key = `${snapshot.tree}:${path}`;
    const cached = directories.get(key);
    if (cached) return cached;
    const pending = (async () => {
      let sha = snapshot.tree;
      if (path) {
        const parts = path.split("/");
        const parent = parts.slice(0, -1).join("/");
        const entry = (await directory(snapshot, parent, signal)).find(
          (entry) => entry.name === parts.at(-1),
        );
        if (entry?.type !== "tree") throw new Error("Папка не найдена");
        sha = entry.sha;
      }
      const data = await api.readTree(repository, sha, signal);
      if (data.truncated) throw new Error("GitHub вернул неполный список этой папки");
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
  const searchPaths = snapshotPathSearch(async (tree) => {
    const { entries, truncated } = await api.readTree(repository, tree, undefined, true);
    return {
      paths: entries
        .filter(
          (entry) =>
            entry.type === "tree" || (entry.type === "blob" && entry.size <= 5 * 1024 * 1024),
        )
        .map((entry) => ({
          path: entry.name,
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
    assetUrl(path) {
      return deviceUrl(
        `/api/integrations/github/browse/asset?${new URLSearchParams({ repository, sha: metadata.tree, path })}`,
      );
    },
    scopeAssetUrl(scope, path) {
      return scope.kind === "commit"
        ? deviceUrl(
            `/api/integrations/github/browse/asset?${new URLSearchParams({ repository, commit: scope.rev, path })}`,
          )
        : "";
    },
    async read(action, params, signal) {
      const snapshot = params.rev ? await snapshotAt(params.rev) : metadata;
      const path = params.path || "";
      if (action === "root")
        return { root: formatProjectRef({ kind: "github", repository: snapshot.fullName }) };
      if (action === "changes" || action === "compare-file") {
        const name = action === "changes" ? "compare-changes" : "compare-file";
        return (api.readGit ?? readGit)(name, { ...params, repository }, signal);
      }
      if (action === "tree")
        return snapshotTreePage(await directory(snapshot, path, signal), path, params);
      if (action === "paths") return searchPaths(snapshot.tree, params, signal);
      if (action !== "file") throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
      if (
        !path ||
        path.includes("\\") ||
        path.includes("\0") ||
        path.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw new Error("Неверный путь файла");
      const parts = path.split("/");
      const entry = (await directory(snapshot, parts.slice(0, -1).join("/"), signal)).find(
        (entry) => entry.name === parts.at(-1),
      );
      if (entry?.type !== "blob") throw new Error("Файл не найден");
      if (entry.size > 5 * 1024 * 1024)
        throw new Error("Просмотр файлов больше 5 MiB пока недоступен");
      const file = await api.readFile(repository, entry.sha, path, signal);
      return readonlyFileContent(path, file);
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
  const pulls = numberedReadProvider(
    "pulls",
    "pull",
    "pull request",
    repository,
    api.readPulls ?? readPulls,
    api.readPull ?? readPull,
  );
  const discussions = numberedReadProvider(
    "discussions",
    "discussion",
    "обсуждения",
    repository,
    api.readDiscussions ?? readDiscussions,
    api.readDiscussion ?? readDiscussion,
  );
  return {
    id: "github",
    layout: "editor",
    utility: workspaceUtility,
    sidebar: [
      { id: "issues", title: "Issues" },
      { id: "pulls", title: "Pull requests" },
      { id: "discussions", title: "Discussions" },
      { id: "pipelines", title: "Pipelines", requires: "pipelines" },
      { id: "releases", title: "Releases", requires: "releases" },
    ],
    tabs: [
      inboxTab,
      connectionTab,
      singletonTab(
        "repository",
        "github:repository",
        "О репозитории",
        "Информация о репозитории GitHub",
      ),
      issueTab,
      pullTab,
      discussionTab,
      pipelineTab,
      jobTab,
      releaseTab,
    ],
    features: readonlyWorkspaceFeatures,
    providers: {
      files,
      git,
      issues,
      pulls,
      discussions,
      pipelines: pipelineProvider(repository, api),
      releases: releaseProvider(repository, api),
    },
  };
}
