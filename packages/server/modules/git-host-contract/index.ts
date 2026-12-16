import type {
  GitHostSearchHit,
  GitHostSyncAuth,
} from "@ai-projector/core/modules/git-hosts/index.ts";
import type { ProjectRef } from "@ai-projector/core/modules/project/index.ts";
import type { CloneHooks } from "../git-import/index.ts";
import type { Project } from "../projects/index.ts";
import type { RouteDefinition } from "../transport/index.ts";

export interface GitHostSecretTarget {
  label: string;
  enabled(): Promise<boolean>;
  connected(): Promise<boolean>;
  connect(token: string): Promise<unknown>;
}

/**
 * Everything the generic code needs from a hosted Git service. The adapter owns all host-specific
 * request shapes, URLs, credential rules and route handlers; common modules only call this contract.
 */
export interface GitHostAdapter {
  id: string;
  title: string;
  /** Prefix of hosted project ids and launcher items, e.g. `gh:`. */
  itemPrefix: string;
  /** Launcher wording: "репозиторий GitHub" / "проект GitLab". */
  noun: string;
  actionTitle: string;
  launcherImport: boolean;

  status(): Promise<unknown>;
  configure(body: Record<string, unknown>): Promise<unknown>;
  connect(body: Record<string, unknown>): Promise<unknown>;
  disconnect(): Promise<unknown>;
  reveal(): Promise<unknown>;
  repositories(page: number): Promise<unknown>;
  beginLogin?(): Promise<unknown>;
  pollLogin?(body: Record<string, unknown>): Promise<unknown>;

  importProject(body: Record<string, unknown>): Promise<{ project: Project }>;
  cloneProject(body: Record<string, unknown>, hooks?: CloneHooks): Promise<{ project: Project }>;

  search(query: string): Promise<GitHostSearchHit[]>;
  routeHit(hit: GitHostSearchHit): string | undefined;
  routeForRef(ref: ProjectRef): string;
  /** Route for a repository identifier accepted by the launcher/host API. */
  openRoute(repository: string): Promise<string>;

  /** Repository description stored in `origin` of a local project, or null for another host. */
  repositoryFromRemote(remote: string): Promise<unknown>;
  /** Credentials for fetch/pull/push to an HTTPS remote; undefined when the host is not ours. */
  syncCredentials(host: string): Promise<GitHostSyncAuth | undefined>;

  secret?: GitHostSecretTarget;
  /** Host-specific HTTP routes (browse, search, emojis, write actions). */
  routes(): RouteDefinition[];
}
