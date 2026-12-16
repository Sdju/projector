import {
  githubProjectRoute,
  githubRepositoryFromRemote,
} from "@ai-projector/core/modules/github/index.ts";
import type { GitHostAdapter } from "../../git-host-contract/index.ts";
import {
  beginGithubLogin,
  cloneGithubProject,
  configureGithub,
  connectGithub,
  disconnectGithub,
  githubEmojis,
  githubRepositories,
  githubStatus,
  importGithubProject,
  pollGithubLogin,
  revealGithubToken,
  searchGithubRepositories,
} from "../../github/index.ts";
import { integrationConfig } from "../../integration-store/index.ts";
import { json, type RouteDefinition } from "../../transport/index.ts";
import { githubBrowseRoutes } from "./routes.ts";

export const githubGitHostAdapter: GitHostAdapter = {
  id: "github",
  title: "GitHub",
  itemPrefix: "gh:",
  noun: "репозиторий GitHub",
  actionTitle: "Открыть репозиторий",
  launcherImport: false,

  status: githubStatus,
  configure: configureGithub,
  connect: connectGithub,
  disconnect: disconnectGithub,
  reveal: revealGithubToken,
  repositories: githubRepositories,
  beginLogin: beginGithubLogin,
  pollLogin: pollGithubLogin,
  importProject: importGithubProject,
  cloneProject: cloneGithubProject,

  search: searchGithubRepositories,
  routeHit: (hit) => githubProjectRoute(hit.fullName),
  routeForRef: (ref) => {
    if (ref.kind !== "github") throw new Error("Ссылка не относится к GitHub");
    return githubProjectRoute(ref.repository);
  },
  openRoute: async (repository) => githubProjectRoute(repository),

  repositoryFromRemote: async (remote) => githubRepositoryFromRemote(remote),
  syncCredentials: async (host) => {
    if (host !== "github.com") return undefined;
    const config = await integrationConfig("github");
    const token = config.enabled ? config.credentials.token || "" : "";
    return token
      ? { username: "x-access-token", tokenEnv: "PROJECTOR_GITHUB_TOKEN", token }
      : undefined;
  },
  secret: {
    label: "GitHub",
    enabled: async () => (await integrationConfig("github")).enabled,
    connected: async () => Boolean((await integrationConfig("github")).credentials.token),
    connect: (token) => connectGithub({ token }),
  },
  routes: (): RouteDefinition[] => [
    {
      method: "GET",
      path: "/api/integrations/github/emojis",
      handler: async ({ res }) => {
        res.setHeader("Cache-Control", "private, max-age=3600");
        json(res, 200, await githubEmojis());
      },
    },
    ...githubBrowseRoutes(),
  ],
};
