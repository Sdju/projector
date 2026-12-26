import { afterEach, expect, test, vi } from "vite-plus/test";
import { effectScope, nextTick, ref } from "vue";
import { announceAgentTurnEnd } from "../modules/agent-core/index.ts";
import { registerWorkspaceProfile } from "../modules/workspace-api/index.ts";
import { useWorkspaceGit } from "../modules/workspace/lib/workspace-git.ts";

afterEach(() => vi.unstubAllGlobals());

function stubWindow() {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  return target;
}

function registerGitProfile(id, onRead) {
  registerWorkspaceProfile(id, {
    id,
    layout: "editor",
    features: { git: true },
    providers: {
      git: {
        read: async (action) => {
          onRead(id, action);
          return { available: true, branch: `branch-${id}`, changes: [] };
        },
      },
    },
  });
}

test("useWorkspaceGit reloads on agent turn end, tracks project switch without duplicate subscriptions, and cleans up", async () => {
  stubWindow();
  const reads = [];
  registerGitProfile("git-a", (id, action) => reads.push(`${id}:${action}`));
  registerGitProfile("git-b", (id, action) => reads.push(`${id}:${action}`));

  const projectId = ref("git-a");
  const scope = effectScope();
  try {
    const git = scope.run(() =>
      useWorkspaceGit({
        projectId: () => projectId.value,
        enabled: true,
      }),
    );

    announceAgentTurnEnd("git-b");
    expect(reads).toStrictEqual([]);

    announceAgentTurnEnd("git-a");
    await vi.waitFor(() => expect(git.overview.git.value.branch).toBe("branch-git-a"));
    expect(reads).toStrictEqual(["git-a:git"]);

    // Switching project unsubscribes the old listener and subscribes once for the new project.
    projectId.value = "git-b";
    await nextTick();
    announceAgentTurnEnd("git-a");
    expect(reads).toStrictEqual(["git-a:git"]);

    announceAgentTurnEnd("git-b");
    await vi.waitFor(() => expect(git.overview.git.value.branch).toBe("branch-git-b"));
    expect(reads).toStrictEqual(["git-a:git", "git-b:git"]);

    // Reset clears overview state back to empty.
    git.reset();
    expect(git.overview.git.value.branch).toBe("");

    // Disposing the scope removes the listener completely.
    scope.stop();
    announceAgentTurnEnd("git-b");
    await nextTick();
    expect(reads).toStrictEqual(["git-a:git", "git-b:git"]);
  } finally {
    scope.stop();
  }
});

test("useWorkspaceGit skips subscriptions and loading when disabled", async () => {
  stubWindow();
  const reads = [];
  registerGitProfile("git-disabled", (id, action) => reads.push(`${id}:${action}`));

  const scope = effectScope();
  try {
    const git = scope.run(() =>
      useWorkspaceGit({
        projectId: () => "git-disabled",
        enabled: false,
      }),
    );

    await git.load();
    announceAgentTurnEnd("git-disabled");
    await nextTick();
    expect(reads).toStrictEqual([]);
  } finally {
    scope.stop();
  }
});
