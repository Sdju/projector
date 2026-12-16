import type { GitHostAdapter } from "../git-host-contract/index.ts";
import { githubGitHostAdapter } from "../git-host-kinds/github/index.ts";
import { gitlabGitHostAdapter } from "../git-host-kinds/gitlab/index.ts";
import { hotState } from "../hot-state/index.ts";

const adapters = hotState("projectorGitHostAdapters", () => new Map<string, GitHostAdapter>());
const builtins = hotState("projectorBuiltinGitHosts", () => new WeakSet<GitHostAdapter>());

/** Registers a hosted Git service implementation; registering the same id again replaces it. */
export function registerGitHostAdapter(adapter: GitHostAdapter): void {
  adapters.set(adapter.id, adapter);
}

export function gitHostAdapter(id: string): GitHostAdapter | undefined {
  return adapters.get(id);
}

export function gitHostAdapters(): GitHostAdapter[] {
  return [...adapters.values()];
}

/** The adapter owning a launcher result id (`gh:...`, `gl:...`). */
export function gitHostAdapterForItem(id: string): GitHostAdapter | undefined {
  return gitHostAdapters().find((adapter) => id.startsWith(adapter.itemPrefix));
}

/** Built-in hosts; a test/plugin override registered under the same id stays in place. */
export function registerBuiltinGitHosts(): void {
  for (const adapter of [githubGitHostAdapter, gitlabGitHostAdapter]) {
    const existing = adapters.get(adapter.id);
    if (existing && !builtins.has(existing)) continue;
    registerGitHostAdapter(adapter);
    builtins.add(adapter);
  }
}

registerBuiltinGitHosts();
