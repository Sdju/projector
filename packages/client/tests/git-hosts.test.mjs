import { expect, test } from "vite-plus/test";
import { projectRoute } from "../modules/project/project-route.ts";
import {
  clientGitHost,
  clientGitHostForPath,
  clientGitHostForRef,
} from "../modules/git-hosts/index.ts";

test("client Git adapters own routes, labels and path suggestions", () => {
  expect(projectRoute("gh:/octo/repo")).toBe("/gh/projects/octo/repo");
  expect(projectRoute("gl:/gitlab.com/group/project")).toBe(
    "/gl/projects/gitlab.com/group/project",
  );
  expect(clientGitHostForPath("gl:/gitlab.com/group/project")?.id).toBe("gitlab");
  expect(clientGitHostForPath("/tmp/repo")).toBe(undefined);
  const githubRepo = { kind: "github", repository: "octo/repo" };
  expect(clientGitHostForRef(githubRepo)?.id).toBe("github");
  expect(clientGitHost("github")?.pathBar.suggestionPath(githubRepo, githubRepo)).toBe("gh:/octo");
  expect(
    clientGitHost("github")?.pathBar.suggestionPath({ kind: "github", repository: "" }, githubRepo),
  ).toBe("gh:/octo");
  expect(clientGitHost("gitlab")?.pathBar.canSuggest("gl:/")).toBe(false);
  expect(clientGitHost("gitlab")?.pathBar.canSuggest("gl:/gitlab.com")).toBe(true);
});
