import { expect, test, vi } from "vite-plus/test";
import {
  createGithubConnectionProfile,
  createGithubEnabledLocalProfile,
  createGithubWorkspaceProfile,
} from "../modules/github-workspace/source.ts";
import { createGitlabWorkspaceProfile } from "../modules/gitlab-workspace/source.ts";
import {
  registerWorkspaceProfile,
  workspaceCapabilities,
  workspaceRequest,
  workspaceScopeRequest,
  workspaceScopeAssetUrl,
  searchWorkspace,
  findWorkspacePaths,
  workspaceAssetUrl,
  saveWorkspaceFile,
  moveWorkspaceEntry,
  mutateWorkspaceEntry,
  initializeWorkspaceGit,
  mutateWorkspaceGit,
  mutateWorkspaceBranch,
} from "../modules/workspace-api/index.ts";
import { isEditable, isMarkdown } from "../modules/workspace/open-file.ts";
import { registerBuiltinClientAgents } from "../app/agents.ts";

registerBuiltinClientAgents();

test("GitHub authentication opens an empty workspace without local or remote data access", async () => {
  const projectId = "gh:/vuejs/core";
  const disconnect = registerWorkspaceProfile(
    projectId,
    createGithubConnectionProfile("vuejs/core"),
  );
  try {
    expect(await workspaceRequest(projectId, "root")).toStrictEqual({ root: projectId });
    expect(await workspaceRequest(projectId, "tree")).toStrictEqual({
      entries: [],
      truncated: false,
    });
    expect(Object.values(workspaceCapabilities(projectId)).every((value) => !value)).toBeTruthy();
    await expect(workspaceRequest(projectId, "file", { path: "README.md" })).rejects.toThrow(
      /Подключите GitHub/,
    );
    await expect(workspaceRequest(projectId, "issues")).rejects.toThrow(/недоступно/);
    await expect(saveWorkspaceFile(projectId, "README.md", "changed", "")).rejects.toThrow(
      /только для чтения/,
    );
  } finally {
    disconnect();
  }
});

test("the shared workspace uses a readonly source for tree, files, assets and refresh", async () => {
  const initial = {
    fullName: "octocat/repo",
    branch: "main",
    commit: "a".repeat(40),
    tree: "b".repeat(40),
    empty: false,
    private: false,
    description: "",
  };
  let revision = 0;
  const calls = [];
  const metadata = [];
  const profile = createGithubWorkspaceProfile(
    "octocat/repo",
    initial,
    "",
    (value) => metadata.push(value),
    {
      async readGit(action, params) {
        return { action, params };
      },
      async readRepository() {
        revision++;
        return { ...initial, commit: "c".repeat(40), tree: "d".repeat(40) };
      },
      async readTree(repository, sha) {
        calls.push(sha);
        return {
          truncated: false,
          entries:
            sha === "e".repeat(40)
              ? [
                  {
                    name: "main.ts",
                    type: "blob",
                    sha: revision ? "2".repeat(40) : "1".repeat(40),
                    mode: "100644",
                    size: 8,
                  },
                ]
              : [
                  { name: "src", type: "tree", sha: "e".repeat(40), mode: "040000", size: 0 },
                  { name: "module", type: "commit", sha: "f".repeat(40), mode: "160000", size: 0 },
                ],
        };
      },
      async readFile(repository, sha) {
        return { content: sha, binary: false, image: null, size: 40 };
      },
      async readIssues(repository, params) {
        return { action: "issues", repository, params };
      },
      async readIssue(repository, number) {
        return { action: "issue", repository, number };
      },
      async readPulls(repository, params) {
        return { action: "pulls", repository, params };
      },
      async readPull(repository, number) {
        return { action: "pull", repository, number };
      },
      async readDiscussions(repository, params) {
        return { action: "discussions", repository, params };
      },
      async readDiscussion(repository, number) {
        return { action: "discussion", repository, number };
      },
      async readReleases(repository, params) {
        return { action: "releases", repository, params };
      },
      async readRelease(repository, tag) {
        return { action: "release", repository, tag };
      },
    },
  );
  const unregister = registerWorkspaceProfile("remote-test", profile);
  try {
    expect(await workspaceRequest("remote-test", "log", { limit: "50" })).toStrictEqual({
      action: "log",
      params: { limit: "50", repository: "octocat/repo", sha: initial.commit },
    });
    const root = await workspaceRequest("remote-test", "tree");
    expect(root.entries[0]).toStrictEqual({
      name: "src",
      path: "src",
      directory: true,
      executable: false,
      disabled: false,
    });
    expect(root.entries[1].disabled).toBe(true);
    const file = await workspaceRequest("remote-test", "file", { path: "src/main.ts" });
    expect(file.readonly).toBe(true);
    expect(file.content).toBe("1".repeat(40));
    expect(isEditable({ ...file, key: "file" })).toBe(false);
    await workspaceRequest("remote-test", "tree", { path: "src" });
    expect(calls.length).toBe(2);
    expect(workspaceAssetUrl("remote-test", "docs/image.png").includes(initial.tree)).toBeTruthy();
    await profile.providers.files.refresh();
    expect(metadata.length).toBe(1);
    expect((await workspaceRequest("remote-test", "log")).params.sha).toBe("c".repeat(40));
    expect(
      workspaceAssetUrl("remote-test", "docs/image.png").includes("d".repeat(40)),
    ).toBeTruthy();
    expect((await workspaceRequest("remote-test", "file", { path: "src/main.ts" })).content).toBe(
      "2".repeat(40),
    );
    expect(calls.length).toBe(4);
    expect((await workspaceRequest("remote-test", "git")).branch).toBe("main");
    expect(workspaceCapabilities("remote-test").git).toBe(true);
    expect(workspaceCapabilities("remote-test").issues).toBe(true);
    expect(
      await workspaceRequest("remote-test", "issues", { state: "open", page: "1" }),
    ).toStrictEqual({
      action: "issues",
      repository: "octocat/repo",
      params: { state: "open", page: "1" },
    });
    expect(await workspaceRequest("remote-test", "issue", { number: "7" })).toStrictEqual({
      action: "issue",
      repository: "octocat/repo",
      number: 7,
    });
    await expect(workspaceRequest("remote-test", "issue", { number: "nope" })).rejects.toThrow();
    expect(workspaceCapabilities("remote-test").pulls).toBe(true);
    expect(await workspaceRequest("remote-test", "pulls", { state: "all" })).toStrictEqual({
      action: "pulls",
      repository: "octocat/repo",
      params: { state: "all" },
    });
    expect(await workspaceRequest("remote-test", "pull", { number: "9" })).toStrictEqual({
      action: "pull",
      repository: "octocat/repo",
      number: 9,
    });
    await expect(workspaceRequest("remote-test", "pull", { number: "0" })).rejects.toThrow();
    expect(workspaceCapabilities("remote-test").discussions).toBe(true);
    expect(
      await workspaceRequest("remote-test", "discussions", { page: "Y3Vyc29y" }),
    ).toStrictEqual({
      action: "discussions",
      repository: "octocat/repo",
      params: { page: "Y3Vyc29y" },
    });
    expect(await workspaceRequest("remote-test", "discussion", { number: "4" })).toStrictEqual({
      action: "discussion",
      repository: "octocat/repo",
      number: 4,
    });
    expect(workspaceCapabilities("remote-test").releases).toBe(true);
    expect(await workspaceRequest("remote-test", "releases", { page: "1" })).toStrictEqual({
      action: "releases",
      repository: "octocat/repo",
      params: { page: "1" },
    });
    expect(await workspaceRequest("remote-test", "release", { tag: "v1.2.3" })).toStrictEqual({
      action: "release",
      repository: "octocat/repo",
      tag: "v1.2.3",
    });
    await expect(workspaceRequest("remote-test", "release", { tag: "" })).rejects.toThrow();
    expect(profile.providers.git.write).toBe(undefined);
    for (const action of ["search", "external", "diff"])
      await expect(workspaceRequest("remote-test", action)).rejects.toThrow();
    await expect(workspaceRequest("remote-test", "file", { path: "../secret" })).rejects.toThrow();
    expect(workspaceCapabilities("remote-test").terminals).toBe(false);
    expect(workspaceCapabilities("remote-test").persist).toBe(false);
    expect(
      isMarkdown({ path: "README.md", content: "# Readonly", key: "readme", readonly: true }),
    ).toBe(true);
    expect(
      isMarkdown({
        path: "README.md",
        content: "# Snapshot",
        key: "readme",
        scope: { kind: "commit", rev: "a".repeat(40) },
      }),
    ).toBe(true);
    expect(
      isMarkdown({
        path: "README.md",
        content: "# Compare",
        key: "readme",
        original: "",
        scope: { kind: "compare", from: "a".repeat(40), to: "b".repeat(40) },
      }),
    ).toBe(false);
  } finally {
    unregister();
  }
  expect(workspaceCapabilities("local-test").write).toBe(true);
});

test("a remote profile reads a tree and its files at a pinned commit", async () => {
  const live = {
    fullName: "octocat/repo",
    branch: "main",
    commit: "1".repeat(40),
    tree: "2".repeat(40),
    empty: false,
    private: false,
    description: "",
  };
  const pinned = {
    ...live,
    commit: "3".repeat(40),
    tree: "4".repeat(40),
  };
  const calls = [];
  const profile = createGithubWorkspaceProfile("octocat/repo", live, "", () => {}, {
    async readRepository(repository, ref) {
      calls.push({ repository, ref });
      return ref === pinned.commit ? pinned : live;
    },
    async readTree(repository, sha, _signal, recursive = false) {
      if (recursive) {
        calls.push({ repository, sha, recursive });
        return {
          truncated: true,
          entries: [
            { name: "src/pinned.ts", type: "blob", size: 5 },
            { name: "src/hidden.ts", type: "blob", size: 5 },
            { name: "vendor", type: "commit" },
          ],
        };
      }
      calls.push({ repository, sha });
      return {
        truncated: false,
        entries: [
          {
            name: sha === pinned.tree ? "pinned.ts" : "live.ts",
            type: "blob",
            sha: sha === pinned.tree ? "5".repeat(40) : "6".repeat(40),
            mode: "100644",
            size: 3,
          },
        ],
      };
    },
    async readFile(repository, sha) {
      return { content: sha.slice(0, 3), binary: false, image: null, size: 3 };
    },
    async readGit() {
      throw new Error("unexpected history read");
    },
  });
  const unregister = registerWorkspaceProfile("pinned-remote-test", profile);
  try {
    const scope = { kind: "commit", rev: pinned.commit };
    const tree = await workspaceScopeRequest("pinned-remote-test", scope, "tree");
    expect(tree.entries.map((entry) => entry.name)).toStrictEqual(["pinned.ts"]);
    const file = await workspaceScopeRequest("pinned-remote-test", scope, "file", {
      path: "pinned.ts",
    });
    expect(file.content).toBe("555");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      expect(url).toBe("/api/ide/files-exclude");
      return Response.json({ exclude: { "**/hidden.ts": true } });
    });
    const results = await workspaceScopeRequest("pinned-remote-test", scope, "paths", {
      q: "",
      filesOnly: "true",
      recent: JSON.stringify(["src/hidden.ts", "vendor", "src/pinned.ts"]),
    });
    expect(results).toStrictEqual({
      paths: [{ path: "src/pinned.ts", directory: false }],
      truncated: true,
    });
    await workspaceScopeRequest("pinned-remote-test", scope, "paths", { q: "pinned" });
    expect(calls.filter((call) => call.recursive)).toStrictEqual([
      { repository: "octocat/repo", sha: pinned.tree, recursive: true },
    ]);
    expect(calls.filter((call) => call.ref === pinned.commit).length).toBe(1);
    expect(calls.some((call) => call.sha === pinned.tree)).toBe(true);
    expect(workspaceCapabilities("pinned-remote-test").snapshots).toBe(true);
    expect(workspaceScopeAssetUrl("pinned-remote-test", scope, "docs/picture.png")).toContain(
      `commit=${pinned.commit}`,
    );
    expect(() =>
      workspaceScopeAssetUrl(
        "pinned-remote-test",
        { kind: "compare", from: pinned.commit, to: live.commit },
        "docs/picture.png",
      ),
    ).toThrow(/вложения снимка/);
    const liveTree = await workspaceRequest("pinned-remote-test", "tree");
    expect(liveTree.entries.map((entry) => entry.name)).toStrictEqual(["live.ts"]);
  } finally {
    unregister();
  }
});

test("a local project with a GitHub origin keeps local providers and adds issues", async () => {
  const profile = createGithubEnabledLocalProfile("/tmp/app", "octocat/repo");
  expect(profile.id).toBe("local-github");
  expect(profile.sidebar.some((section) => section.id === "issues")).toBeTruthy();
  expect(profile.sidebar.some((section) => section.id === "pulls")).toBeTruthy();
  expect(profile.tabs.some((tab) => tab.id === "repository")).toBeTruthy();
  expect(profile.tabs.some((tab) => tab.id === "issue")).toBeTruthy();
  expect(profile.tabs.some((tab) => tab.id === "pull")).toBeTruthy();
  expect(profile.sidebar.some((section) => section.id === "discussions")).toBeTruthy();
  expect(profile.tabs.some((tab) => tab.id === "discussion")).toBeTruthy();
  expect(profile.sidebar.some((section) => section.id === "releases")).toBeTruthy();
  expect(profile.tabs.some((tab) => tab.id === "release")).toBeTruthy();
  expect(profile.sidebar.some((section) => section.id === "pipelines")).toBeTruthy();
  const pipeline = profile.tabs.find((tab) => tab.id === "pipeline");
  const job = profile.tabs.find((tab) => tab.id === "job");
  expect(pipeline?.key({ id: 42908773281 })).toBe("pipeline:42908773281");
  expect(pipeline?.path({ id: 42908773281 })).toBe("Pipeline #42908773281");
  expect(pipeline?.path({ number: 12 })).toBe("Pipeline #12");
  expect(pipeline?.path({ id: 42908773281, number: 12 })).toBe("Pipeline #42908773281");
  expect(pipeline?.path({ id: "42908773281" })).toBe("Pipeline #42908773281");
  expect(pipeline?.path({})).toBe("Pipeline");
  expect(pipeline?.title({ id: 42908773281, title: "Windows" }, "")).toBe(
    "Windows · Pipeline #42908773281",
  );
  expect(job?.key({ id: 99 })).toBe("job:99");
  expect(job?.path({ id: 99 })).toBe("Job #99");
  expect(job?.path({})).toBe("Job");
  const calls = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    calls.push(String(url));
    return Response.json({ issues: [], next: null });
  });
  const unregister = registerWorkspaceProfile("local-github-test", profile);
  try {
    const capabilities = workspaceCapabilities("local-github-test");
    expect(capabilities.write).toBe(true);
    expect(capabilities.git).toBe(true);
    expect(capabilities.search).toBe(true);
    expect(capabilities.issues).toBe(true);
    expect(capabilities.releases).toBe(true);
    expect(capabilities.terminals).toBe(true);
    await workspaceRequest("local-github-test", "issues", { state: "open", page: "1" });
    expect(calls[0]).toMatch(/repository=octocat%2Frepo/);
  } finally {
    fetch.mockRestore();
    unregister();
  }
});

test("readonly guards reject all shared write helpers before any HTTP request", async () => {
  const unregister = registerWorkspaceProfile("readonly-test", {
    id: "readonly",
    layout: "editor",
    features: {},
    providers: {
      files: {
        read: async () => {
          throw new Error("unexpected read");
        },
        assetUrl: () => "",
      },
    },
  });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("unexpected network mutation");
  });
  try {
    const operations = [
      () => saveWorkspaceFile("readonly-test", "file", "next", "old"),
      () => moveWorkspaceEntry("readonly-test", "file", "dir"),
      () => mutateWorkspaceEntry("readonly-test", "delete", "file"),
      () => initializeWorkspaceGit("readonly-test"),
      () => mutateWorkspaceGit("readonly-test", "stage", "file"),
      () => mutateWorkspaceBranch("readonly-test", "checkout", { name: "main" }),
    ];
    for (const run of operations) await expect(run()).rejects.toThrow(/только для чтения/);
    expect(fetch.mock.calls.length).toBe(0);
  } finally {
    fetch.mockRestore();
    unregister();
  }
});

test("a profile is a set of replaceable providers and capabilities follow from them", async () => {
  const { createWorkspaceProfiles, profileCapabilities, workspaceProfile } =
    await import("../modules/workspace-api/index.ts");
  const calls = [];
  const memory = {
    id: "memory",
    layout: "editor",
    features: { terminals: true },
    providers: {
      files: { read: async (action) => (calls.push(action), { entries: [] }), assetUrl: () => "" },
      git: { read: async () => ({ branch: "x" }), write: async () => ({}) },
    },
  };
  const profiles = createWorkspaceProfiles(
    [{ match: (id) => id.startsWith("mem:"), create: () => memory }],
    () => ({ ...memory, id: "fallback", providers: { files: memory.providers.files } }),
  );
  expect(profiles.resolve("mem:a")).toBe(memory);
  expect(profiles.resolve("/tmp/a").id).toBe("fallback");
  const capabilities = profileCapabilities(memory);
  expect([
    capabilities.write,
    capabilities.git,
    capabilities.search,
    capabilities.terminals,
  ]).toStrictEqual([false, true, false, true]);
  expect(profileCapabilities(profiles.resolve("/tmp/a")).git).toBe(false);
  expect(workspaceProfile("/tmp/local").id).toBe("local");
  expect(profileCapabilities(workspaceProfile("/tmp/local")).write).toBe(true);
});

test("path search accepts a committed file scope and a limit", async () => {
  const calls = [];
  const unregister = registerWorkspaceProfile("paths-scope-test", {
    id: "paths-scope",
    layout: "editor",
    features: {},
    providers: {
      files: {
        read: async (action, params) => {
          calls.push({ action, params });
          return { paths: [{ path: "ui/SearchPanel.vue", directory: false }] };
        },
        assetUrl: () => "",
      },
    },
  });
  try {
    const result = await findWorkspacePaths(
      "paths-scope-test",
      "SearchPanel",
      undefined,
      { kind: "commit", rev: "b".repeat(40) },
      100,
    );
    expect(result).toStrictEqual([{ path: "ui/SearchPanel.vue", directory: false }]);
    expect(calls).toStrictEqual([
      {
        action: "paths",
        params: { q: "SearchPanel", limit: "100", rev: "b".repeat(40) },
      },
    ]);
  } finally {
    unregister();
  }
});

test("search accepts a committed file scope", async () => {
  const unregister = registerWorkspaceProfile("search-scope-test", {
    id: "search-scope",
    layout: "editor",
    features: {},
    providers: {
      files: { read: async () => ({}), assetUrl: () => "" },
      search: { read: async (action, params) => ({ action, params }) },
    },
  });
  try {
    const result = await searchWorkspace(
      "search-scope-test",
      "hello",
      { caseSensitive: true, wholeWord: true },
      undefined,
      { kind: "commit", rev: "a".repeat(40) },
    );
    expect(result).toStrictEqual({
      action: "search",
      params: {
        q: "hello",
        case: "true",
        word: "true",
        regex: "false",
        rev: "a".repeat(40),
      },
    });
  } finally {
    unregister();
  }
});

test("a remote GitLab workspace sends the snapshot ref to blob search", async () => {
  const initial = {
    fullName: "group/project",
    description: "",
    defaultBranch: "main",
    branch: "main",
    commit: "a".repeat(40),
    private: false,
    empty: false,
    archived: false,
    visibility: "public",
    webUrl: "",
    httpUrlToRepo: "",
    owner: "",
    avatarUrl: "",
    stars: 0,
    forks: 0,
    openIssues: 0,
    openMergeRequests: 0,
    language: "",
    languages: {},
    license: "",
    homepage: "",
    topics: [],
    createdAt: "",
    updatedAt: "",
  };
  const calls = [];
  const profile = createGitlabWorkspaceProfile(
    "gitlab.com/group/project",
    "gitlab.com",
    "group/project",
    initial,
    "main",
    () => {},
    {
      async readRepository() {
        return initial;
      },
      async readTree() {
        return { entries: [], truncated: false };
      },
      async readFile() {
        return { content: "", binary: false, image: null, size: 0 };
      },
      async searchSnapshots(repository, params) {
        calls.push({ repository, params });
        return { hits: [], truncated: false };
      },
      async readReleases(repository, params) {
        return { action: "releases", repository, params };
      },
      async readRelease(repository, tag) {
        return { action: "release", repository, tag };
      },
    },
  );
  const unregister = registerWorkspaceProfile("gitlab-search-test", profile);
  try {
    expect(workspaceCapabilities("gitlab-search-test").search).toBe(true);
    expect(workspaceCapabilities("gitlab-search-test").releases).toBe(true);
    expect(await workspaceRequest("gitlab-search-test", "releases", { page: "1" })).toStrictEqual({
      action: "releases",
      repository: "gitlab.com/group/project",
      params: { page: "1" },
    });
    expect(await workspaceRequest("gitlab-search-test", "release", { tag: "v1" })).toStrictEqual({
      action: "release",
      repository: "gitlab.com/group/project",
      tag: "v1",
    });
    await searchWorkspace(
      "gitlab-search-test",
      "FileScope",
      { caseSensitive: false, wholeWord: false, regex: false },
      undefined,
      { kind: "commit", rev: "b".repeat(40) },
    );
    expect(calls).toStrictEqual([
      {
        repository: "gitlab.com/group/project",
        params: {
          q: "FileScope",
          case: "false",
          word: "false",
          regex: "false",
          rev: "b".repeat(40),
        },
      },
    ]);
  } finally {
    unregister();
  }
});

test("external file reads go through the files provider", async () => {
  const profile = {
    id: "external-test",
    layout: "full",
    features: {
      terminals: false,
      docker: false,
      agent: false,
      settings: false,
      persist: false,
      externalFiles: true,
    },
    providers: {
      files: {
        assetUrl: () => "",
        async read(action, params) {
          return { action, params };
        },
      },
    },
  };
  const unregister = registerWorkspaceProfile("external-test", profile);
  try {
    expect(
      await workspaceRequest("external-test", "external", { path: "C:/tmp/report.html" }),
    ).toStrictEqual({ action: "external", params: { path: "C:/tmp/report.html" } });
  } finally {
    unregister();
  }
});
