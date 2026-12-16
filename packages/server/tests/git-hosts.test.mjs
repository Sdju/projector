import { expect, test } from "vite-plus/test";

test("built-in Git adapters are registered and own their project routes", async () => {
  const { gitHostAdapter, gitHostAdapterForItem, gitHostAdapters } =
    await import("../modules/git-hosts/index.ts");
  expect(gitHostAdapters().map((host) => host.id)).toStrictEqual(["github", "gitlab"]);
  expect(gitHostAdapter("github")?.routeForRef({ kind: "github", repository: "octo/repo" })).toBe(
    "/gh/projects/octo/repo",
  );
  expect(
    gitHostAdapter("gitlab")?.routeForRef({
      kind: "gitlab",
      instance: "gitlab.com",
      path: "group/project",
    }),
  ).toBe("/gl/projects/gitlab.com/group/project");
  expect(gitHostAdapterForItem("gh:octo/repo")?.id).toBe("github");
  expect(gitHostAdapterForItem("gl:gitlab.com/group/project")?.id).toBe("gitlab");
  expect(gitHostAdapterForItem("project:/tmp/repo")).toBe(undefined);
});

test("token integrations are assembled from the adapters, not from a fixed union", async () => {
  const { tokenIntegrations } =
    await import("../modules/agents/projector/modules/tools/secrets/secret-destination.ts");
  expect(tokenIntegrations().map((item) => item.id)).toStrictEqual([
    "github",
    "gitlab",
    "web_search",
  ]);
});

test("server and client Git host registries stay in parity", async () => {
  const { gitHostAdapters } = await import("../modules/git-hosts/index.ts");
  const { clientGitHosts } = await import("../../client/modules/git-hosts/index.ts");
  expect(clientGitHosts().map((host) => host.id)).toStrictEqual(
    gitHostAdapters().map((host) => host.id),
  );
  expect(
    gitHostAdapters()
      .find((host) => host.id === "gitlab")
      ?.routeHit({ fullName: "group/project", description: "", private: false }),
  ).toBe(undefined);
});
