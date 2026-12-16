import type { ProjectRef } from "@ai-projector/core/modules/project/index.ts";
import type { ClientGitHost } from "../git-host-contract/index.ts";
import { githubClientGitHost } from "../git-host-kinds/github/index.ts";
import { gitlabClientGitHost } from "../git-host-kinds/gitlab/index.ts";

const hosts = new Map<string, ClientGitHost>(
  [githubClientGitHost, gitlabClientGitHost].map((host) => [host.id, host]),
);

/** Registers client presentation of a hosted Git service; registering again replaces it. */
export function registerClientGitHost(host: ClientGitHost): void {
  hosts.set(host.id, host);
}

export function clientGitHost(id: string): ClientGitHost | undefined {
  return hosts.get(id);
}

export function clientGitHosts(): ClientGitHost[] {
  return [...hosts.values()];
}

/** The adapter for a hosted project ref; `undefined` for a local path. */
export function clientGitHostForRef(ref: ProjectRef): ClientGitHost | undefined {
  return ref.kind === "local" ? undefined : clientGitHost(ref.kind);
}

export function clientGitHostForPath(path: string): ClientGitHost | undefined {
  return clientGitHosts().find((host) => path.startsWith(host.prefix));
}
