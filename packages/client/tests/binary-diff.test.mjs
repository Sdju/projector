import { ref } from "vue";
import { afterEach, expect, test } from "vite-plus/test";
import { formatByteSize } from "@ai-projector/core/modules/workspace/index.ts";
import { registerWorkspaceProfile } from "../modules/workspace-api/index.ts";
import { resolveOpenFileDiffFields } from "../modules/workspace/lib/read-file.ts";
import { createDiffOpeners } from "../modules/workspace/lib/open-diff-files.ts";

const PROJECT_ID = "binary-diff-test-project";

function registerMockProfile(readImpl) {
  const profile = {
    capabilities: { write: false, externalFiles: false },
    providers: {
      files: {
        assetUrl: (path) => `/asset?path=${encodeURIComponent(path)}`,
        scopeAssetUrl: (scope, path) =>
          scope.kind === "commit"
            ? `/scope-asset?rev=${encodeURIComponent(scope.rev)}&path=${encodeURIComponent(path)}`
            : "",
        read: readImpl,
      },
      git: { read: readImpl },
      pulls: { read: readImpl },
    },
  };
  registerWorkspaceProfile(PROJECT_ID, profile);
}

afterEach(() => {
  registerMockProfile(() => Promise.reject(new Error("unexpected call")));
});

test("formatByteSize formats bytes, kilobytes, megabytes and gigabytes", () => {
  expect(formatByteSize(0)).toBe("0 Б");
  expect(formatByteSize(512)).toBe("512 Б");
  expect(formatByteSize(1536)).toBe("1,5 КБ");
  expect(formatByteSize(2 * 1024 * 1024)).toBe("2 МБ");
  expect(formatByteSize(null)).toBe("");
  expect(formatByteSize(undefined)).toBe("");
});

test("resolveOpenFileDiffFields maps working, staged and compare image URLs", () => {
  registerMockProfile(() => Promise.resolve({}));

  const working = resolveOpenFileDiffFields(
    PROJECT_ID,
    "img/logo.png",
    {
      path: "img/logo.png",
      original: "",
      modified: "",
      staged: false,
      binary: true,
      image: true,
      originalImage: true,
      originalSize: 100,
      size: 200,
      status: "M",
    },
    { external: false, staged: false },
  );
  expect(working.image).toBe("/asset?path=img%2Flogo.png");
  expect(working.originalImage).toBe("/scope-asset?rev=%3Aindex&path=img%2Flogo.png");
  expect(working.originalSize).toBe(100);
  expect(working.diffStatus).toBe("M");

  const stagedRename = resolveOpenFileDiffFields(
    PROJECT_ID,
    "img/new.png",
    {
      path: "img/new.png",
      original: "",
      modified: "",
      staged: true,
      binary: true,
      image: true,
      originalImage: true,
      originalPath: "img/old.png",
      status: "R",
    },
    { external: false, staged: true },
  );
  expect(stagedRename.image).toBe("/scope-asset?rev=%3Aindex&path=img%2Fnew.png");
  expect(stagedRename.originalImage).toBe("/scope-asset?rev=HEAD&path=img%2Fold.png");

  const compared = resolveOpenFileDiffFields(
    PROJECT_ID,
    "img/pic.png",
    {
      path: "img/pic.png",
      original: "",
      modified: "",
      binary: true,
      image: false,
      originalImage: true,
      originalSize: 50,
    },
    {
      external: false,
      scope: { kind: "compare", from: "aaaa111", to: "bbbb222" },
    },
  );
  expect(compared.image).toBeUndefined();
  expect(compared.originalImage).toBe("/scope-asset?rev=aaaa111&path=img%2Fpic.png");
});

test("createDiffOpeners resolves commit and pull request image diffs per side", async () => {
  const responses = new Map([
    [
      "commit-diff:logo.png",
      {
        path: "logo.png",
        original: "",
        modified: "",
        hash: "2222222",
        parent: "1111111",
        parentHash: "1111111111111111111111111111111111111111",
        binary: true,
        image: true,
        originalImage: true,
        originalSize: 10,
        size: 20,
        status: "M",
      },
    ],
    [
      "pull-diff:added.png",
      {
        path: "added.png",
        original: "",
        modified: "",
        hash: "headsha",
        parent: "basesha",
        parentHash: "baseshafull",
        binary: true,
        image: true,
        originalImage: false,
        status: "A",
      },
    ],
    [
      "pull-diff:fork-added.png",
      {
        path: "fork-added.png",
        original: "",
        modified: "",
        hash: "headsha",
        parent: "basesha",
        parentHash: "baseshafull",
        binary: true,
        image: false,
        originalImage: false,
        status: "A",
      },
    ],
    [
      "pull-diff:renamed.bin",
      {
        path: "renamed.bin",
        originalPath: "old.png",
        original: "",
        modified: "",
        hash: "headsha",
        parent: "basesha",
        parentHash: "baseshafull",
        binary: true,
        status: "R",
      },
    ],
  ]);
  registerMockProfile((action, params) => {
    const data = responses.get(`${action}:${params.path}`);
    if (!data) return Promise.reject(new Error(`missing ${action}:${params.path}`));
    return Promise.resolve(data);
  });

  const tabs = ref([]);
  let generation = 0;
  const openers = createDiffOpeners({
    projectId: () => PROJECT_ID,
    tabs,
    selectTab: () => {},
    dropPreview: () => {},
    generation: () => generation,
    begin: () => ++generation,
    finish: () => {},
    fail: (_gen, message) => {
      throw new Error(message);
    },
  });

  await openers.openCommitFile("2222222", "logo.png");
  expect(tabs.value[0]).toMatchObject({
    path: "logo.png",
    binary: true,
    image: "/scope-asset?rev=2222222&path=logo.png",
    originalImage: "/scope-asset?rev=1111111111111111111111111111111111111111&path=logo.png",
    originalSize: 10,
    size: 20,
    diffStatus: "M",
  });

  await openers.openPullFile(7, "added.png", "headsha");
  expect(tabs.value[1]).toMatchObject({
    path: "added.png",
    binary: true,
    image: "/scope-asset?rev=headsha&path=added.png",
    originalImage: undefined,
    diffStatus: "A",
  });

  await openers.openPullFile(7, "fork-added.png", "headsha");
  expect(tabs.value[2]).toMatchObject({
    path: "fork-added.png",
    binary: true,
    image: undefined,
    originalImage: undefined,
    diffStatus: "A",
  });

  await openers.openPullFile(7, "renamed.bin", "headsha");
  expect(tabs.value[3]).toMatchObject({
    path: "renamed.bin",
    originalPath: "old.png",
    binary: true,
    image: undefined,
    originalImage: "/scope-asset?rev=baseshafull&path=old.png",
    diffStatus: "R",
  });
});
