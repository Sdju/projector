import {
  GITLAB_DEFAULT_INSTANCE,
  gitlabProjectRoute,
  gitlabRepositoryFromRemote,
  normalizeGitlabInstance,
  normalizeGitlabProjectPath,
} from "@ai-projector/core/modules/gitlab/index.ts";
import type { GitHostAdapter } from "../../git-host-contract/index.ts";
import {
  beginGitlabLogin,
  cloneGitlabProject,
  configureGitlab,
  connectGitlab,
  disconnectGitlab,
  gitlabAccessToken,
  gitlabBaseUrl,
  gitlabCloneTarget,
  gitlabRepositories,
  gitlabStatus,
  importGitlabProject,
  pollGitlabLogin,
  revealGitlabToken,
  searchGitlabProjects,
} from "../../gitlab/index.ts";
import { integrationConfig } from "../../integration-store/index.ts";
import { gitlabRoutes } from "./routes.ts";

export const gitlabGitHostAdapter: GitHostAdapter = {
  id: "gitlab",
  title: "GitLab",
  itemPrefix: "gl:",
  noun: "проект GitLab",
  actionTitle: "Открыть проект GitLab",
  launcherImport: true,

  status: gitlabStatus,
  configure: configureGitlab,
  connect: connectGitlab,
  disconnect: disconnectGitlab,
  reveal: revealGitlabToken,
  repositories: gitlabRepositories,
  beginLogin: beginGitlabLogin,
  pollLogin: pollGitlabLogin,
  importProject: importGitlabProject,
  cloneProject: cloneGitlabProject,

  search: searchGitlabProjects,
  routeHit: (hit) => (hit.instance ? gitlabProjectRoute(hit.instance, hit.fullName) : undefined),
  routeForRef: (ref) => {
    if (ref.kind !== "gitlab") throw new Error("Ссылка не относится к GitLab");
    return gitlabProjectRoute(ref.instance, ref.path);
  },
  openRoute: async (repository) => {
    const target = await gitlabCloneTarget(repository);
    return gitlabProjectRoute(target.instance, target.path);
  },

  /**
   * GitLab instance and project path when the project's `origin` points at GitLab, otherwise null.
   * A self-hosted remote is accepted only for the configured instance; the install prefix of that
   * instance is removed from the path, and credentials of the remote never leave this function.
   */
  repositoryFromRemote: async (remote) => {
    const repository = gitlabRepositoryFromRemote(remote);
    if (!repository) return null;
    let configured = GITLAB_DEFAULT_INSTANCE;
    let configuredHost = GITLAB_DEFAULT_INSTANCE;
    let prefix = "";
    try {
      const base = new URL(gitlabBaseUrl((await integrationConfig("gitlab")).settings.url));
      configured = normalizeGitlabInstance(base.origin);
      // SSH and scp remotes carry no web port, so the host alone identifies the same instance.
      configuredHost = normalizeGitlabInstance(base.hostname);
      prefix = base.pathname.replace(/^\/+|\/+$/g, "");
    } catch {
      // An unusable setting must not break local projects: only gitlab.com stays reachable.
    }
    if (
      repository.instance !== configured &&
      repository.instance !== configuredHost &&
      repository.instance !== GITLAB_DEFAULT_INSTANCE
    )
      return null;
    // SSH scp remotes name the host without the web port; canonical links use the configured instance.
    const instance = repository.instance === configuredHost ? configured : repository.instance;
    let path = repository.path;
    if (
      prefix &&
      (repository.instance === configured || repository.instance === configuredHost) &&
      path.startsWith(`${prefix}/`)
    )
      path = path.slice(prefix.length + 1);
    try {
      return { instance, path: normalizeGitlabProjectPath(path) };
    } catch {
      return null;
    }
  },
  /** Credentials of the configured instance; a self-hosted token never follows a gitlab.com link. */
  syncCredentials: async (host) => {
    const config = await integrationConfig("gitlab");
    if (!config.enabled || !config.credentials.token) return undefined;
    let base: string;
    let configured: string;
    try {
      base = gitlabBaseUrl(config.settings.url);
      configured = new URL(base).hostname.toLowerCase();
    } catch {
      base = "https://gitlab.com";
      configured = "gitlab.com";
    }
    if (host !== configured) return undefined;
    // A gitlab.com alias must not receive a token meant for a private instance.
    if (host === "gitlab.com" && configured !== "gitlab.com") return undefined;
    const token = await gitlabAccessToken(base, config.credentials).catch(
      () => config.credentials.token || "",
    );
    return token ? { username: "oauth2", tokenEnv: "PROJECTOR_GITLAB_TOKEN", token } : undefined;
  },
  secret: {
    label: "GitLab",
    enabled: async () => (await integrationConfig("gitlab")).enabled,
    connected: async () => Boolean((await integrationConfig("gitlab")).credentials.token),
    connect: (token) => connectGitlab({ token }),
  },
  routes: gitlabRoutes,
};
