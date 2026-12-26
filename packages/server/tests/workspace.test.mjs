import { afterAll, expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  readdir,
  symlink,
  readFile,
  lstat,
  chmod,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
  listProjectDirectory,
  projectEntryInfo,
  readProjectFile,
  searchProject,
  projectGit,
  projectHostedRepository,
  projectComparison,
  projectGutter,
  initializeProjectGit,
  mutateProjectGit,
  moveProjectEntry,
  mutateProjectEntry,
  revealProjectEntry,
  saveProjectFile,
  readProjectImage,
  readProjectGitImage,
  previewProjectFile,
  withFilesExclude,
} from "../modules/workspace/index.ts";
import {
  projectRelativePath,
  previewBrowserFile,
} from "../../client/modules/workspace/file-drop.ts";
import {
  defaultFilesExclude,
  moveDestination,
  parentPath,
  relocatedPath,
} from "../../core/modules/workspace/index.ts";
import { githubRepositoryFromRemote } from "../../core/modules/github/index.ts";
import { fitImage, zoomImageAt } from "../../client/modules/ui/runtime/image-viewport.ts";

/** Workspace excludes are global settings; isolate them from the developer machine. */
function withDefaultExcludes(run) {
  return withFilesExclude(defaultFilesExclude(), run);
}

const posix = process.platform !== "win32";
// A real directory outside every project, standing in for /etc and /tmp on every platform.
const outside = mkdtempSync(join(tmpdir(), "projector-outside-"));
writeFileSync(join(outside, "passwd"), "outside");
afterAll(() => rmSync(outside, { recursive: true, force: true }));
test("image zoom keeps the cursor anchor fixed, including at zoom limits", () => {
  const initial = { zoom: 2, x: 40, y: -30 };
  const anchor = { x: 130, y: 75 };
  for (const requested of [0.0001, 0.5, 4, 100]) {
    const next = zoomImageAt(initial, requested, anchor.x, anchor.y);
    expect(next.zoom >= 1 / 64 && next.zoom <= 32).toBeTruthy();
    expect((anchor.x - next.x) / next.zoom).toBe((anchor.x - initial.x) / initial.zoom);
    expect((anchor.y - next.y) / next.zoom).toBe((anchor.y - initial.y) / initial.zoom);
  }
  expect(fitImage(2000, 1000, 1048, 548)).toBe(0.5);
  expect(fitImage(200, 100, 1048, 548)).toBe(5);
  expect(fitImage(20, 10, 1048, 548)).toBe(32);
});
test("incremental image zoom stops at 100% in both directions and can continue afterward", () => {
  for (const [start, requested] of [
    [0.99, 1.01],
    [1.01, 0.99],
    [0.5, 2],
    [2, 0.5],
  ]) {
    const original = { zoom: start, x: 20, y: -40 };
    const stopped = zoomImageAt(original, requested, 120, 60);
    expect(stopped.zoom).toBe(1);
    expect((120 - stopped.x) / stopped.zoom).toBe((120 - original.x) / original.zoom);
    expect((60 - stopped.y) / stopped.zoom).toBe((60 - original.y) / original.zoom);
    expect(zoomImageAt(stopped, requested, 120, 60).zoom).toBe(requested);
  }
  expect(zoomImageAt({ zoom: 0.5, x: 0, y: 0 }, 0.75, 0, 0).zoom).toBe(0.75);
});
test("file drops preserve external contents and distinguish project paths", async () => {
  expect(projectRelativePath("/tmp/project", "/tmp/project/README.md")).toBe("README.md");
  expect(projectRelativePath("/tmp/project/", "/tmp/project/src/file.ts")).toBe("src/file.ts");
  expect(projectRelativePath("/tmp/project", "/tmp/project-other/file.ts")).toBe(undefined);
  const file = new File(["# External\n"], "external.md");
  expect(await previewBrowserFile(file)).toStrictEqual({
    path: "external.md",
    content: "# External\n",
  });
  await expect(previewBrowserFile(new File(["a\0b"], "binary.bin"))).rejects.toThrow(
    /Бинарный файл/,
  );
  // Text files have no 1 MB limit any more; only images stay capped.
  expect(
    (await previewBrowserFile(new File(["a".repeat(1024 * 1024 + 1)], "large.txt"))).content,
  ).toHaveLength(1024 * 1024 + 1);
  await expect(
    previewBrowserFile(new File([new Uint8Array(8 * 1024 * 1024 + 1)], "large.png")),
  ).rejects.toThrow(/больше 8 МБ/);
  const svg = "<svg xmlns='http://www.w3.org/2000/svg'/>";
  expect(await previewBrowserFile(new File([svg], "external.SVG"))).toStrictEqual({
    path: "external.SVG",
    content: svg,
  });
  const image = await previewBrowserFile(
    new File([new Uint8Array([137, 80, 78, 71])], "external.png"),
  );
  expect(image.image.startsWith("blob:")).toBeTruthy();
  URL.revokeObjectURL(image.image);
});

test("entry rename moves a file and refuses to overwrite an existing name", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-entries-"));
    try {
      await mutateProjectEntry(base, "create-directory", "", "", "folder");
      await mutateProjectEntry(base, "create-file", "", "folder", "note.md");
      await writeFile(join(base, "folder/note.md"), "draft");
      expect(
        await mutateProjectEntry(base, "rename", "folder/note.md", "", "new.md"),
      ).toStrictEqual({
        source: "folder/note.md",
        destination: "folder/new.md",
      });
      await mutateProjectEntry(base, "create-file", "", "folder", "other.md");
      await expect(
        mutateProjectEntry(base, "rename", "folder/new.md", "", "other.md"),
      ).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
test("entry info sums sizes and counts without following symlinks", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-info-"));
  try {
    await mkdir(join(base, "folder/nested"), { recursive: true });
    await writeFile(join(base, "folder/a.txt"), "12345");
    await writeFile(join(base, "folder/nested/b.txt"), "123");
    await symlink(join(base, "folder/a.txt"), join(base, "folder/alias"));
    const folder = await projectEntryInfo(base, "folder");
    expect(folder).toMatchObject({
      path: "folder",
      name: "folder",
      directory: true,
      files: 2,
      directories: 1,
      links: 1,
      skipped: 0,
      truncated: false,
    });
    expect(folder.size).toBeGreaterThanOrEqual(8);
    expect(folder.modified).toBeTruthy();
    const file = await projectEntryInfo(base, "folder/a.txt");
    expect(file).toMatchObject({
      path: "folder/a.txt",
      name: "a.txt",
      directory: false,
      size: 5,
      files: 1,
      directories: 0,
      links: 0,
      skipped: 0,
      truncated: false,
    });
    const root = await projectEntryInfo(base);
    expect(root.directory).toBe(true);
    expect(root.files).toBeGreaterThanOrEqual(2);
    await expect(projectEntryInfo(base, "../outside")).rejects.toMatchObject({ status: 403 });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
test("entry copy preserves contents and never overwrites an existing name", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-entries-"));
    try {
      await mutateProjectEntry(base, "create-directory", "", "", "folder");
      await mutateProjectEntry(base, "create-file", "", "folder", "new.md");
      await writeFile(join(base, "folder/new.md"), "draft");
      await mutateProjectEntry(base, "copy", "folder", "", "copy");
      expect(await readFile(join(base, "copy/new.md"), "utf8")).toBe("draft");
      for (const action of ["create-file", "create-directory", "copy"])
        await expect(mutateProjectEntry(base, action, "folder", "", "copy")).rejects.toMatchObject({
          status: 409,
        });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
test("entry copy refuses to copy a directory into its own subtree", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-entries-"));
    try {
      await mkdir(join(base, "folder"));
      await expect(
        mutateProjectEntry(base, "copy", "folder", "folder", "child"),
      ).rejects.toMatchObject({
        status: 400,
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
test("entry trash moves deletions aside and refuses a symlinked trash directory", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-entries-"));
    try {
      for (const folder of ["folder", "copy"]) {
        await mkdir(join(base, folder));
        await writeFile(join(base, folder, "new.md"), "draft");
      }
      execFileSync("git", ["-C", base, "init", "-q"]);
      await mutateProjectEntry(base, "delete", "folder");
      const trashed = (await readdir(join(base, ".projector-trash"))).filter(
        (name) => name !== ".projector-meta",
      );
      expect(trashed.length).toBe(1);
      expect(
        (await projectGit(base)).changes.every(
          (change) => !change.path.includes(".projector-trash"),
        ),
      ).toBeTruthy();
      expect(await readFile(join(base, ".projector-trash", trashed[0], "new.md"), "utf8")).toBe(
        "draft",
      );
      expect((await listProjectDirectory(base)).entries.map((entry) => entry.name)).toStrictEqual([
        "copy",
      ]);
      await rm(join(base, ".projector-trash"), { recursive: true });
      await symlink(tmpdir(), join(base, ".projector-trash"));
      await expect(mutateProjectEntry(base, "delete", "copy")).rejects.toMatchObject({
        status: 403,
      });
      expect(await readFile(join(base, "copy/new.md"), "utf8")).toBe("draft");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
test("entry actions reject traversal, invalid names and symlinked directories", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-entries-"));
    try {
      await mkdir(join(base, "folder"));
      await symlink(base, join(base, "alias"));
      for (const action of ["rename", "delete", "copy"])
        for (const path of ["", "../outside", "alias", "alias/folder", ".git/config"])
          await expect(mutateProjectEntry(base, action, path, "", "valid")).rejects.toMatchObject({
            status: 403,
          });
      for (const path of ["../outside", join(base, "folder")])
        await expect(revealProjectEntry(base, path)).rejects.toMatchObject({ status: 403 });
      for (const name of [
        "../outside",
        "a/b",
        "a\\b",
        ".",
        "..",
        ".git",
        ".projector-trash",
        "\0",
        "   ",
      ])
        await expect(mutateProjectEntry(base, "create-file", "", "", name)).rejects.toMatchObject({
          status: 400,
        });
      await expect(
        mutateProjectEntry(base, "create-file", "", "alias", "valid"),
      ).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
test("Text file saves preserve text and mode, reject stale drafts and contain writes", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-markdown-"));
    try {
      await writeFile(join(base, "readme.md"), "# Original\r\n", { mode: 0o640 });
      await saveProjectFile(base, "readme.md", "# Новый текст\r\n", "# Original\r\n");
      expect(await readFile(join(base, "readme.md"), "utf8")).toBe("# Новый текст\r\n");
      if (process.platform !== "win32")
        expect((await lstat(join(base, "readme.md"))).mode & 0o777).toBe(0o640);
      await expect(
        saveProjectFile(base, "readme.md", "stale", "# Original\r\n"),
      ).rejects.toMatchObject({
        status: 409,
      });
      const competing = await Promise.allSettled([
        saveProjectFile(base, "readme.md", "first", "# Новый текст\r\n"),
        saveProjectFile(base, "readme.md", "second", "# Новый текст\r\n"),
      ]);
      expect(competing.filter((result) => result.status === "fulfilled").length).toBe(1);
      expect(competing.find((result) => result.status === "rejected").reason.status).toBe(409);
      await symlink(join(base, "readme.md"), join(base, "alias.md"));
      await mkdir(join(base, ".git"));
      await writeFile(join(base, ".git/config.md"), "protected");
      for (const path of ["../outside.md", "/tmp/outside.md", "alias.md", ".git/config.md"])
        await expect(saveProjectFile(base, path, "test", "")).rejects.toMatchObject({
          status: 403,
        });
      for (const path of ["plain.ts", "settings.json", ".gitignore", "LICENSE"]) {
        await writeFile(join(base, path), "original\r\n", { mode: 0o750 });
        await saveProjectFile(base, path, "Изменено\r\n", "original\r\n");
        expect(await readFile(join(base, path), "utf8")).toBe("Изменено\r\n");
        if (process.platform !== "win32")
          expect((await lstat(join(base, path))).mode & 0o777).toBe(0o750);
        await expect(saveProjectFile(base, path, "stale", "original\r\n")).rejects.toMatchObject({
          status: 409,
        });
      }
      await writeFile(join(base, "binary.bin"), Buffer.from([0, 1]));
      await expect(saveProjectFile(base, "binary.bin", "text", "")).rejects.toMatchObject({
        status: 415,
      });
      await expect(saveProjectFile(base, "readme.md", "\0", "first")).rejects.toMatchObject({
        status: 415,
      });
      await writeFile(join(base, "picture.png"), Buffer.from([137, 80, 78, 71]));
      const image = await readProjectImage(base, "picture.png");
      expect(image.type).toBe("image/png");
      expect(image.content).toStrictEqual(Buffer.from([137, 80, 78, 71]));
      expect(await previewProjectFile(base, "picture.png")).toStrictEqual({
        path: "picture.png",
        content: "",
        image: true,
      });
      await expect(readProjectImage(base, "readme.md")).rejects.toMatchObject({ status: 415 });
      await expect(readProjectImage(base, "../picture.png")).rejects.toMatchObject({ status: 403 });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});
test("file tree and Git changes report execute bits for files, including chmod-only changes", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-executable-"));
  const runGit = (...args) => execFileSync("git", ["-C", base, ...args]);
  try {
    if (!posix) {
      // No execute bits here: a file counts as executable by its PATHEXT extension.
      for (const name of ["plain.ts", "run.cmd", "tool.EXE", "script.ps1"])
        await writeFile(join(base, name), "test\n");
      const found = (await listProjectDirectory(base)).entries;
      const flag = (name) => found.find((entry) => entry.name === name).executable;
      expect([
        flag("plain.ts"),
        flag("run.cmd"),
        flag("tool.EXE"),
        flag("script.ps1"),
      ]).toStrictEqual([false, true, true, true]);
      runGit("init", "-q");
      const changes = (await projectGit(base)).changes;
      const executable = (path) => changes.find((entry) => entry.path === path).executable;
      expect([executable("plain.ts"), executable("run.cmd")]).toStrictEqual([false, true]);
      return;
    }
    await mkdir(join(base, "folder"), { mode: 0o755 });
    for (const [name, mode] of [
      ["plain.ts", 0o644],
      ["run", 0o755],
      ["group-only", 0o610],
      ["other-only", 0o601],
    ]) {
      await writeFile(join(base, name), "test\n");
      await chmod(join(base, name), mode);
    }
    const entries = (await listProjectDirectory(base)).entries;
    expect(entries.find((entry) => entry.name === "folder").executable).toBe(false);
    expect(entries.find((entry) => entry.name === "plain.ts").executable).toBe(false);
    for (const name of ["run", "group-only", "other-only"])
      expect(entries.find((entry) => entry.name === name).executable, name).toBe(true);
    runGit("init", "-q");
    const untracked = (await projectGit(base)).changes;
    expect(untracked.find((entry) => entry.path === "run").executable).toBe(true);
    runGit("config", "user.name", "Test");
    runGit("config", "user.email", "test@example.test");
    runGit("config", "core.filemode", "true");
    runGit("add", "plain.ts");
    runGit("commit", "-qm", "initial");
    await chmod(join(base, "plain.ts"), 0o755);
    expect(
      (await projectGit(base)).changes.find((entry) => entry.path === "plain.ts").executable,
    ).toBe(true);
    await chmod(join(base, "run"), 0o644);
    expect(
      (await listProjectDirectory(base)).entries.find((entry) => entry.name === "run").executable,
    ).toBe(false);
    await rm(join(base, "plain.ts"));
    expect(
      (await projectGit(base)).changes.find((entry) => entry.path === "plain.ts").executable,
    ).toBe(false);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
test("moves preserve contents, never overwrite, and reject self, traversal, excluded and symlink paths", async () => {
  expect(parentPath("src/nested/file.ts")).toBe("src/nested");
  expect(parentPath("file.ts")).toBe("");
  expect(moveDestination("src/file.ts", "")).toBe("file.ts");
  expect(moveDestination("src/file.ts", "docs")).toBe("docs/file.ts");
  // A sibling whose name starts with `src` is not inside `src`.
  expect(moveDestination("src", "src-other")).toBe("src-other/src");
  expect(relocatedPath("src/nested/file.ts", "src", "docs/src")).toBe("docs/src/nested/file.ts");
  expect(relocatedPath("src-other/file.ts", "src", "docs/src")).toBe("src-other/file.ts");
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-move-"));
    try {
      for (const folder of ["src/nested", "docs", "other", ".git", "node_modules"])
        await mkdir(join(base, folder), { recursive: true });
      await writeFile(join(base, "src/nested/файл с пробелом.ts"), "preserved");
      await writeFile(join(base, "docs/collision"), "destination");
      await writeFile(join(base, "src/collision"), "source");
      await symlink(join(base, "docs"), join(base, "alias"));
      await symlink(outside, join(base, "external"));
      await symlink(join(base, "missing"), join(base, "docs/dangling"));
      await writeFile(join(base, "src/dangling"), "keep");
      expect(await moveProjectEntry(base, "src/nested/файл с пробелом.ts", "docs")).toStrictEqual({
        source: "src/nested/файл с пробелом.ts",
        destination: "docs/файл с пробелом.ts",
      });
      expect(await readFile(join(base, "docs/файл с пробелом.ts"), "utf8")).toBe("preserved");
      await moveProjectEntry(base, "docs/файл с пробелом.ts", "");
      expect(await readFile(join(base, "файл с пробелом.ts"), "utf8")).toBe("preserved");
      await expect(moveProjectEntry(base, "src/collision", "docs")).rejects.toMatchObject({
        status: 409,
      });
      expect(await readFile(join(base, "src/collision"), "utf8")).toBe("source");
      expect(await readFile(join(base, "docs/collision"), "utf8")).toBe("destination");
      await expect(moveProjectEntry(base, "src/dangling", "docs")).rejects.toMatchObject({
        status: 409,
      });
      for (const [source, target, status] of [
        ["", "docs", 400],
        ["src", "src/nested", 400],
        ["src", "src", 400],
        ["src/collision", "src", 400],
        ["../outside", "docs", 403],
        [join(outside, "passwd"), "docs", 403],
        ["src/collision", "../outside", 403],
        ["src/collision", "alias", 403],
        ["alias/collision", "other", 403],
        ["src/collision", "external", 403],
        ["src/collision", ".git", 403],
        ["node_modules", "docs", 403],
        ["src/./collision", "docs", 403],
        ["src/collision", "src/dangling", 400],
      ])
        await expect(moveProjectEntry(base, source, target)).rejects.toMatchObject({ status });
      await moveProjectEntry(base, "src", "other");
      expect((await lstat(join(base, "other/src/nested"))).isDirectory()).toBeTruthy();
      expect(await readFile(join(base, "other/src/collision"), "utf8")).toBe("source");
      await writeFile(join(base, "docs/race"), "one");
      await writeFile(join(base, "other/race"), "two");
      const results = await Promise.allSettled([
        moveProjectEntry(base, "docs/race", ""),
        moveProjectEntry(base, "other/race", ""),
      ]);
      expect(results.filter((result) => result.status === "fulfilled").length).toBe(1);
      expect(results.find((result) => result.status === "rejected").reason.status).toBe(409);
      const winner = await readFile(join(base, "race"), "utf8");
      expect(
        await readFile(join(base, winner === "one" ? "other/race" : "docs/race"), "utf8"),
      ).toBe(winner === "one" ? "two" : "one");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

test("files exclude setting controls tree visibility for node_modules", async () => {
  const root = await mkdtemp(join(tmpdir(), "projector-exclude-project-"));
  try {
    await mkdir(join(root, "node_modules"));
    await writeFile(join(root, "readme.md"), "hi");
    await withFilesExclude(defaultFilesExclude(), async () => {
      expect(
        !(await listProjectDirectory(root)).entries.some((entry) => entry.name === "node_modules"),
      ).toBeTruthy();
      const next = { ...defaultFilesExclude() };
      delete next["**/node_modules"];
      await withFilesExclude(next, async () => {
        expect(
          (await listProjectDirectory(root)).entries.some((entry) => entry.name === "node_modules"),
        ).toBeTruthy();
      });
      expect(
        !(await listProjectDirectory(root)).entries.some((entry) => entry.name === "node_modules"),
      ).toBeTruthy();
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("workspace tree, bounded reading, traversal and symlink containment, literal search", async () => {
  await withDefaultExcludes(async () => {
    const root = await mkdtemp(join(tmpdir(), "projector-workspace-tree-"));
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    try {
      await mkdir(join(root, "src"));
      await mkdir(join(root, "node_modules"));
      await writeFile(join(root, ".gitignore"), "ignored.txt\n");
      await writeFile(join(root, "src/code.ts"), 'const word = "Привет [world]";\n');
      await writeFile(join(root, "ignored.txt"), "[world]");
      await writeFile(join(root, "node_modules/dependency.js"), "[world]");
      await writeFile(join(root, "binary"), Buffer.from([0, 1]));
      await writeFile(join(root, "large"), Buffer.alloc(1024 * 1024 + 1, 65));
      await symlink(outside, join(root, "external"));
      const tree = await listProjectDirectory(root);
      expect(tree.entries[0].directory).toBe(true);
      expect(tree.entries.some((entry) => entry.name === ".gitignore")).toBeTruthy();
      expect(
        !tree.entries.some((entry) => ["node_modules", "external"].includes(entry.name)),
      ).toBeTruthy();
      expect((await readProjectFile(root, "src/code.ts")).content).toMatch(/Привет/);
      await expect(readProjectFile(root, "../outside")).rejects.toMatchObject({ status: 403 });
      await expect(readProjectFile(root, join(outside, "passwd"))).rejects.toMatchObject({
        status: 403,
      });
      await expect(readProjectFile(root, "external/passwd")).rejects.toMatchObject({
        status: 403,
      });
      await expect(readProjectFile(root, "binary")).rejects.toMatchObject({ status: 415 });
      // A file above the old 1 MB limit opens; one from 10 MB up is only announced when asked.
      expect((await readProjectFile(root, "large")).content).toHaveLength(1024 * 1024 + 1);
      expect(await previewProjectFile(root, "large", { ask: true })).toMatchObject({
        content: expect.any(String),
      });
      await writeFile(join(root, "huge"), Buffer.alloc(10 * 1024 * 1024, 65));
      expect(await previewProjectFile(root, "huge", { ask: true })).toStrictEqual({
        path: "huge",
        content: "",
        large: 10 * 1024 * 1024,
      });
      expect((await previewProjectFile(root, "huge")).content).toHaveLength(10 * 1024 * 1024);
      expect((await projectGit(root)).available).toBe(false);
      git("init", "-q");
      git("config", "user.name", "Workspace Test");
      git("config", "user.email", "test@example.test");
      const search = await searchProject(root, "[WORLD]");
      expect(search.hits.map((hit) => [hit.path, hit.line, hit.column])).toStrictEqual([
        ["src/code.ts", 1, 22],
      ]);
      await writeFile(join(root, "src/block.ts"), "alpha\nbeta\ngamma\n");
      const block = await searchProject(root, "alpha\nbeta");
      expect(block.hits.map((hit) => [hit.path, hit.line])).toStrictEqual([["src/block.ts", 1]]);
      expect(block.hits[0]?.text).toContain("alpha\nbeta");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
test("projectGit reports staged and worktree line counts", async () => {
  const root = await mkdtemp(join(tmpdir(), "projector-git-numstat-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Workspace Test");
    git("config", "user.email", "test@example.test");
    await writeFile(join(root, "tracked.txt"), "a\n");
    git("add", "tracked.txt");
    git("commit", "-qm", "initial");
    await writeFile(join(root, "tracked.txt"), "a\nb\n");
    await writeFile(join(root, "staged.txt"), "new\n");
    await writeFile(join(root, "fresh.txt"), "one\ntwo\nthree");
    await writeFile(join(root, "empty.txt"), "");
    await writeFile(join(root, "binary.bin"), Buffer.from([0x00, 0x01, 0x02]));
    git("add", "staged.txt");
    const overview = await projectGit(root);
    const tracked = overview.changes.find((entry) => entry.path === "tracked.txt");
    const staged = overview.changes.find((entry) => entry.path === "staged.txt");
    const fresh = overview.changes.find((entry) => entry.path === "fresh.txt");
    const empty = overview.changes.find((entry) => entry.path === "empty.txt");
    const binary = overview.changes.find((entry) => entry.path === "binary.bin");
    expect(tracked).toMatchObject({ worktreeAdditions: 1, worktreeDeletions: 0 });
    expect(staged).toMatchObject({ indexAdditions: 1, indexDeletions: 0 });
    expect(fresh).toMatchObject({
      index: "?",
      worktree: "?",
      worktreeAdditions: 3,
      worktreeDeletions: 0,
    });
    expect(empty).toMatchObject({ worktreeAdditions: 0, worktreeDeletions: 0 });
    expect(binary).toMatchObject({ index: "?", worktree: "?" });
    expect(binary).not.toHaveProperty("worktreeAdditions");
    expect(binary).not.toHaveProperty("worktreeDeletions");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Git initialization creates a repository and returns the project changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "projector-git-init-"));
  try {
    await writeFile(join(root, "file.txt"), "content\n");
    expect((await projectGit(root)).available).toBe(false);
    const overview = await initializeProjectGit(root);
    expect(overview).toMatchObject({ available: true });
    expect(overview.branch).not.toBe("");
    expect(overview.changes).toMatchObject([{ path: "file.txt", index: "?", worktree: "?" }]);
    expect((await initializeProjectGit(root)).available).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("project comparison reports staged, working, renamed, deleted and nested file contents", async () => {
  await withDefaultExcludes(async () => {
    const root = await mkdtemp(join(tmpdir(), "projector-workspace-git-"));
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    try {
      await mkdir(join(root, "src"));
      await writeFile(join(root, "src/code.ts"), 'const word = "Привет [world]";\n');
      git("init", "-q");
      git("config", "user.name", "Workspace Test");
      git("config", "user.email", "test@example.test");
      git("add", "src/code.ts");
      git("commit", "-qm", "initial");
      await writeFile(join(root, "src/code.ts"), "staged\n");
      git("add", "src/code.ts");
      await writeFile(join(root, "src/code.ts"), "working\n");
      const staged = await projectComparison(root, "src/code.ts", true);
      expect(staged.original).toMatch(/Привет/);
      expect(staged.modified).toBe("staged\n");
      const working = await projectComparison(root, "src/code.ts", false);
      expect(working.original).toBe("staged\n");
      expect(working.modified).toBe("working\n");
      const nested = await projectGit(join(root, "src"));
      expect(nested.changes[0].path).toBe("code.ts");
      expect((await projectComparison(join(root, "src"), "code.ts", false)).original).toBe(
        "staged\n",
      );
      await writeFile(join(root, "new file.ts"), "new\n");
      expect((await projectComparison(root, "new file.ts", false)).original).toBe("");
      git("reset", "--hard", "-q");
      git("mv", "src/code.ts", "src/renamed.ts");
      const rename = await projectComparison(root, "src/renamed.ts", true);
      expect(rename.original).toMatch(/Привет/);
      expect(rename.modified).toBe(rename.original);
      git("reset", "--hard", "-q");
      await rm(join(root, "src/code.ts"));
      expect((await projectComparison(root, "src/code.ts", false)).modified).toBe("");

      // Binary and image diffs return metadata instead of 415, and Git index/HEAD images are readable.
      git("reset", "--hard", "-q");
      const pngV1 = Buffer.from([137, 80, 78, 71, 0, 1]);
      const pngV2 = Buffer.from([137, 80, 78, 71, 0, 2, 3]);
      const pngV3 = Buffer.from([137, 80, 78, 71, 0, 4, 5, 6]);
      await writeFile(join(root, "pic.png"), pngV1);
      await writeFile(join(root, "data.bin"), Buffer.from([0, 1, 2]));
      git("add", "pic.png", "data.bin");
      git("commit", "-qm", "binary baseline");
      await writeFile(join(root, "pic.png"), pngV2);
      git("add", "pic.png");
      await writeFile(join(root, "pic.png"), pngV3);
      await writeFile(join(root, "data.bin"), Buffer.from([0, 1, 2, 3, 4]));

      const stagedImage = await projectComparison(root, "pic.png", true);
      expect(stagedImage).toMatchObject({
        path: "pic.png",
        staged: true,
        binary: true,
        image: true,
        originalImage: true,
        originalSize: pngV1.length,
        size: pngV2.length,
        status: "M",
      });
      const workingImage = await projectComparison(root, "pic.png", false);
      expect(workingImage).toMatchObject({
        path: "pic.png",
        staged: false,
        binary: true,
        image: true,
        originalImage: true,
        originalSize: pngV2.length,
        size: pngV3.length,
        status: "M",
      });
      expect((await readProjectGitImage(root, "HEAD", "pic.png")).content).toStrictEqual(pngV1);
      expect((await readProjectGitImage(root, ":index", "pic.png")).content).toStrictEqual(pngV2);

      const workingBin = await projectComparison(root, "data.bin", false);
      expect(workingBin).toMatchObject({
        path: "data.bin",
        staged: false,
        binary: true,
        originalSize: 3,
        size: 5,
        status: "M",
      });
      expect(workingBin.image).toBeUndefined();

      await writeFile(join(root, "new.png"), pngV1);
      const untrackedImage = await projectComparison(root, "new.png", false);
      expect(untrackedImage).toMatchObject({
        path: "new.png",
        binary: true,
        image: true,
        originalImage: false,
        size: pngV1.length,
        status: "?",
      });

      // Renaming a raster image to a non-image extension only marks the raster side as an image.
      git("reset", "--hard", "-q");
      git("mv", "pic.png", "pic.bin");
      const renamedImageToBin = await projectComparison(root, "pic.bin", true);
      expect(renamedImageToBin).toMatchObject({
        path: "pic.bin",
        originalPath: "pic.png",
        binary: true,
        image: false,
        originalImage: true,
        status: "R",
      });

      await expect(projectComparison(root, "../outside", false)).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

test("Git gutter returns the index text of tracked files only", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-gutter-"));
  try {
    const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
    run("init", "-q");
    run("config", "user.name", "Gutter Test");
    run("config", "user.email", "gutter@example.test");
    await mkdir(join(base, "sub"));
    await writeFile(join(base, "committed.txt"), "one\ntwo\n");
    await writeFile(join(base, "sub", "nested.txt"), "nested\n");
    run("add", ".");
    run("commit", "-qm", "initial");

    await writeFile(join(base, "committed.txt"), "staged\n");
    run("add", "committed.txt");
    await writeFile(join(base, "committed.txt"), "working\n");
    await writeFile(join(base, "untracked.txt"), "x\n");

    expect(await projectGutter(base, "committed.txt")).toStrictEqual({
      available: true,
      original: "staged\n",
    });
    expect(await projectGutter(join(base, "sub"), "nested.txt")).toStrictEqual({
      available: true,
      original: "nested\n",
    });
    expect(await projectGutter(base, "untracked.txt")).toStrictEqual({
      available: false,
      original: "",
    });
    await expect(projectGutter(base, "../outside")).rejects.toMatchObject({ status: 403 });

    const plain = await mkdtemp(join(tmpdir(), "projector-gutter-plain-"));
    try {
      await writeFile(join(plain, "file.txt"), "content\n");
      expect(await projectGutter(plain, "file.txt")).toStrictEqual({
        available: false,
        original: "",
      });
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

/**
 * Workspace HTTP routes read a catalog project from XDG_DATA_HOME; every case
 * gets its own fixture and restores the developer environment even on failure.
 */
async function withWorkspaceApi(run) {
  const { createServer, request: httpRequest } = await import("node:http");
  const { once } = await import("node:events");
  const { gzipSync } = await import("node:zlib");
  const directory = await mkdtemp(join(tmpdir(), "projector-workspace-api-"));
  const externalDirectory = await mkdtemp(join(tmpdir(), "projector-external-preview-"));
  const previousDataHome = process.env.XDG_DATA_HOME;
  let server;
  try {
    const externalPath = join(externalDirectory, "outside.txt");
    const imagePath = join(externalDirectory, "outside.svg");
    await writeFile(externalPath, "External file contents\n");
    await writeFile(imagePath, "<svg xmlns='http://www.w3.org/2000/svg'/>");
    process.env.XDG_DATA_HOME = directory;
    await mkdir(join(directory, "projector"));
    await writeFile(join(directory, "sample.ts"), "const sample = true;\n");
    await writeFile(join(directory, "sample.md"), "# Original\n");
    await writeFile(join(directory, "sample.ts.gz"), gzipSync("const sample = true;\n"));
    await writeFile(
      join(directory, "projector/projects.json"),
      JSON.stringify({
        projects: [
          { id: "workspace-test", path: directory, name: "test", commands: [], createdAt: "" },
        ],
      }),
    );
    const { handleApi } = await import("../app/api.ts");
    server = createServer((req, res) => {
      void handleApi(req, res).then((handled) => {
        if (!handled) res.writeHead(404).end();
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const route = `${base}/api/projects/workspace-test/workspace`;
    return await run({ base, route, directory, externalPath, imagePath, httpRequest });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
    await rm(externalDirectory, { recursive: true, force: true });
    if (previousDataHome === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previousDataHome;
  }
}

test("workspace HTTP routes resolve catalog projects and serve external and project resources", async () => {
  await withWorkspaceApi(async ({ base, route, directory, externalPath, imagePath }) => {
    const external = await fetch(`${route}/external?path=${encodeURIComponent(externalPath)}`);
    expect(external.status).toBe(200);
    expect(await external.json()).toStrictEqual({
      path: externalPath,
      content: "External file contents\n",
    });
    const imagePreview = await (
      await fetch(`${route}/external?path=${encodeURIComponent(imagePath)}`)
    ).json();
    expect(imagePreview).toStrictEqual({
      path: imagePath,
      content: "<svg xmlns='http://www.w3.org/2000/svg'/>",
    });
    // Agents write a Windows path in URL form (`/C:/…`): it is the same file on disk.
    if (!posix) {
      const urlForm = `/${externalPath.replaceAll("\\", "/")}`;
      const rooted = await fetch(`${route}/external?path=${encodeURIComponent(urlForm)}`);
      expect(rooted.status).toBe(200);
      expect(await rooted.json()).toStrictEqual({
        path: urlForm.slice(1),
        content: "External file contents\n",
      });
    }
    const image = await fetch(`${route}/external-asset?path=${encodeURIComponent(imagePath)}`);
    expect(image.headers.get("content-type")).toBe("image/svg+xml");
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await image.text()).toMatch(/<svg/);
    const file = await fetch(`${route}/file?path=sample.ts`);
    expect(file.status).toBe(200);
    expect(file.headers.get("cache-control")).toBe("no-store");
    expect((await file.json()).content).toBe("const sample = true;\n");
    const archive = await fetch(`${route}/file?path=sample.ts.gz`);
    expect(archive.status).toBe(200);
    expect(archive.headers.get("cache-control")).toBe("no-store");
    const preview = await archive.json();
    expect(preview.archive.format).toBe("GZIP");
    expect(preview.archive.entries).toStrictEqual([{ path: "sample.ts", type: "file", size: 21 }]);
    expect(
      (await (await fetch(`${route}/tree`)).json()).entries.some(
        (entry) => entry.path === "sample.ts",
      ),
    ).toBeTruthy();
    const info = await (await fetch(`${route}/info?path=projector`)).json();
    expect(info).toMatchObject({
      path: "projector",
      name: "projector",
      directory: true,
      files: 1,
      directories: 0,
      links: 0,
      truncated: false,
    });
    expect(info.size).toBeGreaterThan(0);
    expect((await (await fetch(`${route}/search?q=sample`)).json()).hits[0].path).toBe("sample.ts");
    expect((await (await fetch(`${route}/git`)).json()).available).toBe(false);
    const save = (body) =>
      fetch(`${route}/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });
    const saved = await save({ path: "sample.md", original: "# Original\n", content: "# Saved\n" });
    expect(saved.status).toBe(200);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await readFile(join(directory, "sample.md"), "utf8")).toBe("# Saved\n");
    const folders = `${base}/api/directories?${new URLSearchParams({ path: directory })}`;
    const folderResponse = await fetch(folders);
    expect(folderResponse.status).toBe(200);
    expect(folderResponse.headers.get("cache-control")).toBe("no-store");
    expect((await folderResponse.json()).entries).toStrictEqual([
      { name: "projector", path: join(directory, "projector") },
    ]);
    const entry = (body) =>
      fetch(`${route}/entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });
    const creation = { action: "create-file", path: "", directory: "", name: "created.md" };
    expect((await entry(creation)).status).toBe(200);
    expect((await entry(creation)).status).toBe(409);
    expect(
      (await entry({ ...creation, action: "rename", path: "created.md", name: "renamed.md" }))
        .status,
    ).toBe(200);
    expect((await entry({ ...creation, action: "delete", path: "renamed.md" })).status).toBe(200);
    expect((await fetch(`${route}/root`)).status).toBe(200);
    const move = (body) =>
      fetch(`${route}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });
    const moved = await move({ path: "sample.ts", directory: "projector" });
    expect(moved.status).toBe(200);
    expect(moved.headers.get("cache-control")).toBe("no-store");
    expect(await moved.json()).toStrictEqual({
      source: "sample.ts",
      destination: "projector/sample.ts",
    });
    expect((await fetch(`${route}/file?path=projector/sample.ts`)).status).toBe(200);
    expect((await fetch(`${route}/file?path=sample.ts`)).status).toBe(400);
  });
});

test("workspace HTTP routes reject foreign origins and hosts", async () => {
  await withWorkspaceApi(async ({ base, route, directory, externalPath, httpRequest }) => {
    expect(
      (
        await fetch(`${route}/external?path=${encodeURIComponent(externalPath)}`, {
          headers: { Origin: "https://foreign.test" },
        })
      ).status,
    ).toBe(403);
    const save = (body, origin = base) =>
      fetch(`${route}/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(body),
      });
    expect(
      (
        await save(
          { path: "sample.md", original: "# Original\n", content: "# Saved\n" },
          "https://foreign.test",
        )
      ).status,
    ).toBe(403);
    expect(
      (await fetch(`${route}/file?path=sample.ts`, { headers: { Origin: "https://foreign.test" } }))
        .status,
    ).toBe(403);
    const foreignStatus = await new Promise((resolve, reject) => {
      const request = httpRequest(
        `${route}/file?path=sample.ts`,
        { headers: { Host: "foreign.test" } },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      request.on("error", reject);
      request.end();
    });
    expect(foreignStatus).toBe(403);
    const folders = `${base}/api/directories?${new URLSearchParams({ path: directory })}`;
    expect((await fetch(folders, { headers: { Origin: "https://foreign.test" } })).status).toBe(
      403,
    );
    const foreignFolder = await new Promise((resolve, reject) => {
      const request = httpRequest(folders, { headers: { Host: "foreign.test" } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on("error", reject);
      request.end();
    });
    expect(foreignFolder).toBe(403);
    const creation = { action: "create-file", path: "", directory: "", name: "created.md" };
    expect(
      (
        await fetch(`${route}/entry`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://foreign.test" },
          body: JSON.stringify(creation),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${route}/move`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://foreign.test" },
          body: JSON.stringify({ path: "sample.ts", directory: "projector" }),
        })
      ).status,
    ).toBe(403);
  });
});

test("workspace HTTP routes reject invalid input, stale drafts and paths outside the project", async () => {
  await withWorkspaceApi(async ({ base, route }) => {
    expect((await fetch(`${route}/external?path=relative.txt`)).status).toBe(400);
    const save = (body) =>
      fetch(`${route}/file`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });
    expect((await save({ path: "sample.md", content: "# Saved\n" })).status).toBe(400);
    await save({ path: "sample.md", original: "# Original\n", content: "# Saved\n" });
    expect(
      (await save({ path: "sample.md", original: "# Original\n", content: "stale" })).status,
    ).toBe(409);
    expect((await fetch(`${route}/file?path=../outside`)).status).toBe(403);
    expect((await fetch(`${route}/info?path=../outside`)).status).toBe(403);
    expect((await fetch(`${base}/api/projects/missing/workspace/tree`)).status).toBe(404);
    const entry = (body) =>
      fetch(`${route}/entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });
    expect((await entry({ action: "delete" })).status).toBe(400);
    const move = (body) =>
      fetch(`${route}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });
    expect((await move({ directory: "projector" })).status).toBe(400);
    expect((await move({ path: "../sample.ts", directory: "projector" })).status).toBe(403);
  });
});

test("path bar lists real directories and symlinks, completes prefixes and rejects invalid paths", async () => {
  const { listDirectories } = await import("../modules/directories/index.ts");
  const base = await mkdtemp(join(tmpdir(), "projector-directories-"));
  try {
    await mkdir(join(base, "alpha"));
    await mkdir(join(base, "alphabet"));
    await mkdir(join(base, "with space"));
    await mkdir(join(base, ".hidden"));
    await writeFile(join(base, "a-file"), "text");
    await symlink(join(base, "alpha"), join(base, "alias"));
    await symlink(join(base, "missing"), join(base, "broken"));
    const listing = await listDirectories(base);
    expect(listing.path).toBe(base);
    expect(listing.entries.map((row) => row.name)).toStrictEqual([
      ".hidden",
      "alias",
      "alpha",
      "alphabet",
      "with space",
    ]);
    const completions = await listDirectories(`${base}/alph`, true);
    expect(completions.entries.map((row) => row.path)).toStrictEqual([
      join(base, "alpha"),
      join(base, "alphabet"),
    ]);
    expect((await listDirectories(`${base}/`, true)).entries.length).toBe(5);
    expect((await listDirectories(join(base, "with space"))).entries.length).toBe(0);
    await expect(listDirectories("relative/path")).rejects.toMatchObject({ status: 400 });
    await expect(listDirectories(`${base}\0`)).rejects.toMatchObject({ status: 400 });
    await expect(listDirectories(join(base, "a-file"))).rejects.toMatchObject({ status: 400 });
    await expect(listDirectories(join(base, "missing"))).rejects.toMatchObject({ status: 400 });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("Git tree backgrounds aggregate nested changes, renames, deletions and conflicts without prefix collisions", async () => {
  const { gitTreeDecorations } = await import("../../core/modules/workspace/index.ts");
  const change = (path, index = " ", worktree = "M", originalPath) => ({
    path,
    index,
    worktree,
    originalPath,
  });
  const changes = [
    change("src/deep/edit.ts"),
    change("src/new.ts", "?", "?"),
    change("src-other/clean.ts", " ", " "),
    change("new/folder/file.txt", "A", "M"),
    change("deleted/old.txt", "D", " "),
    change("destination/moved.ts", "R", " ", "source/moved.ts"),
    change("conflicts/a.txt", "U", "U"),
    change("conflicts/b.txt", "?", "?"),
    change("ignored/file", "!", "!"),
  ];
  const before = structuredClone(changes);
  const decorations = gitTreeDecorations(changes);
  expect(decorations.get("src")).toBe("modified");
  expect(decorations.get("src/deep")).toBe("modified");
  expect(decorations.get("src/deep/edit.ts")).toBe("modified");
  expect(decorations.get("src/new.ts")).toBe("added");
  expect(decorations.has("src-other")).toBe(false);
  expect(decorations.get("new/folder")).toBe("added");
  expect(decorations.get("deleted")).toBe("deleted");
  expect(decorations.get("source")).toBe("deleted");
  expect(decorations.get("destination")).toBe("modified");
  expect(decorations.get("conflicts")).toBe("conflict");
  expect(decorations.has("ignored")).toBe(false);
  expect(gitTreeDecorations([change("file", "A", "A")]).get("file")).toBe("conflict");
  expect(gitTreeDecorations([change("file", "D", "D")]).get("file")).toBe("conflict");
  expect(gitTreeDecorations([]).size).toBe(0);
  expect(changes).toStrictEqual(before);
});

test("Git actions preserve staged content, handle deleted/literal paths and trash untracked files", async () => {
  await withDefaultExcludes(async () => {
    const base = await mkdtemp(join(tmpdir(), "projector-git-actions-"));
    const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
    try {
      run("init", "-q");
      run("config", "user.name", "Test");
      run("config", "user.email", "test@example.test");
      await writeFile(join(base, "file.txt"), "head");
      await writeFile(join(base, "other.txt"), "head");
      run("add", ".");
      run("commit", "-qm", "initial");
      await writeFile(join(base, "file.txt"), "index");
      await mutateProjectGit(base, "stage", "file.txt");
      await writeFile(join(base, "file.txt"), "working");
      const partial = await projectGit(base);
      expect(partial.changes.find((c) => c.path === "file.txt").index).toBe("M");
      expect(partial.changes.find((c) => c.path === "file.txt").worktree).toBe("M");
      await mutateProjectGit(base, "discard", "file.txt");
      expect(await readFile(join(base, "file.txt"), "utf8")).toBe("index");
      expect(run("show", ":file.txt")).toBe("index");
      await mutateProjectGit(base, "unstage", "file.txt");
      expect(run("show", ":file.txt")).toBe("head");
      expect(await readFile(join(base, "file.txt"), "utf8")).toBe("index");
      await rm(join(base, "file.txt"));
      await mutateProjectGit(base, "discard", "file.txt");
      expect(await readFile(join(base, "file.txt"), "utf8")).toBe("head");
      await rm(join(base, "file.txt"));
      await mutateProjectGit(base, "stage", "file.txt");
      expect((await projectGit(base)).changes.find((c) => c.path === "file.txt").index).toBe("D");
      await mutateProjectGit(base, "unstage", "file.txt");
      await mutateProjectGit(base, "discard", "file.txt");
      await writeFile(join(base, "[literal].txt"), "new");
      await writeFile(join(base, "literal.txt"), "other");
      await mutateProjectGit(base, "stage", "[literal].txt");
      expect((await projectGit(base)).changes.find((c) => c.path === "literal.txt").index).toBe(
        "?",
      );
      await mutateProjectGit(base, "unstage", "[literal].txt");
      await mutateProjectGit(base, "discard", "[literal].txt");
      expect(
        (await readdir(join(base, ".projector-trash"))).some((name) =>
          name.endsWith("-[literal].txt"),
        ),
      ).toBeTruthy();
      await writeFile(join(base, "other.txt"), "dirty");
      await writeFile(join(base, "fresh.txt"), "new");
      await mutateProjectGit(base, "discard", ["other.txt", "fresh.txt"]);
      expect(await readFile(join(base, "other.txt"), "utf8")).toBe("head");
      await expect(readFile(join(base, "fresh.txt"), "utf8")).rejects.toMatchObject({
        code: "ENOENT",
      });
      run("mv", "other.txt", "renamed.txt");
      await mutateProjectGit(base, "unstage", "renamed.txt");
      expect(run("diff", "--cached")).toBe("");
      expect(await readFile(join(base, "renamed.txt"), "utf8")).toBe("head");
      for (const path of ["", "../outside", ".git/config", "a/../file.txt"])
        await expect(mutateProjectGit(base, "stage", path)).rejects.toMatchObject({ status: 403 });
      await expect(mutateProjectGit(base, "reset", "literal.txt")).rejects.toMatchObject({
        status: 400,
      });
      await symlink(outside, join(base, "escape"));
      await expect(mutateProjectGit(base, "stage", "escape")).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
});

test("Git unstage works before the first commit, and index writes serialize", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-git-unborn-"));
  const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
  try {
    run("init", "-q");
    await writeFile(join(base, "a.txt"), "a");
    await writeFile(join(base, "b.txt"), "b");
    await Promise.all([
      mutateProjectGit(base, "stage", "a.txt"),
      mutateProjectGit(base, "stage", "b.txt"),
    ]);
    expect(run("ls-files").trim()).toBe("a.txt\nb.txt");
    await writeFile(join(base, "a.txt"), "modified");
    await mutateProjectGit(base, "unstage", "a.txt");
    expect(run("ls-files").trim()).toBe("b.txt");
    expect(await readFile(join(base, "a.txt"), "utf8")).toBe("modified");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("Git mutations stay within nested projects and reject conflict discard", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-git-nested-"));
  const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
  try {
    run("init", "-q");
    run("config", "user.name", "Test");
    run("config", "user.email", "test@example.test");
    await mkdir(join(base, "nested"));
    await writeFile(join(base, "outside.txt"), "outside");
    await writeFile(join(base, "nested/inside.txt"), "inside");
    run("add", ".");
    run("commit", "-qm", "initial");
    await writeFile(join(base, "outside.txt"), "changed outside");
    await writeFile(join(base, "nested/inside.txt"), "changed inside");
    await Promise.all([
      mutateProjectGit(join(base, "nested"), "stage", "inside.txt"),
      mutateProjectGit(base, "stage", "outside.txt"),
    ]);
    await mutateProjectGit(join(base, "nested"), "unstage", "inside.txt");
    expect(run("diff", "--cached", "--name-only").trim()).toBe("outside.txt");
    await mutateProjectGit(join(base, "nested"), "discard", "inside.txt");
    expect(await readFile(join(base, "nested/inside.txt"), "utf8")).toBe("inside");
    expect(await readFile(join(base, "outside.txt"), "utf8")).toBe("changed outside");
    await rm(join(base, "nested"), { recursive: true });
    await mutateProjectGit(base, "discard", "nested/inside.txt");
    expect(await readFile(join(base, "nested/inside.txt"), "utf8")).toBe("inside");
    const blob = run("rev-parse", "HEAD:nested/inside.txt").trim();
    execFileSync("git", ["-C", base, "update-index", "--index-info"], {
      input: `0 ${"0".repeat(40)}\tnested/inside.txt\n100644 ${blob} 1\tnested/inside.txt\n100644 ${blob} 2\tnested/inside.txt\n100644 ${blob} 3\tnested/inside.txt\n`,
    });
    await expect(mutateProjectGit(base, "discard", "nested/inside.txt")).rejects.toMatchObject({
      status: 409,
    });
    await expect(mutateProjectGit(base, "unstage", "nested/inside.txt")).rejects.toMatchObject({
      status: 409,
    });
    await mutateProjectGit(base, "stage", "nested/inside.txt");
    expect(run("ls-files", "--unmerged")).toBe("");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("Git batch actions validate the whole selection and preserve working contents", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-git-batch-"));
  const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
  try {
    run("init", "-q");
    run("config", "user.name", "Test");
    run("config", "user.email", "test@example.test");
    await mkdir(join(base, "folder"));
    for (const path of ["folder/a.txt", "folder/b.txt", "outside.txt"])
      await writeFile(join(base, path), "head");
    run("add", ".");
    run("commit", "-qm", "initial");
    await writeFile(join(base, "folder/a.txt"), "changed a");
    await rm(join(base, "folder/b.txt"));
    await writeFile(join(base, "folder/new.txt"), "new");
    await writeFile(join(base, "outside.txt"), "outside");
    await expect(
      mutateProjectGit(base, "stage", ["folder/a.txt", "missing.txt"]),
    ).rejects.toMatchObject({
      status: 404,
    });
    expect(run("diff", "--cached")).toBe("");
    await expect(
      mutateProjectGit(base, "stage", ["folder/a.txt", "../outside"]),
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(mutateProjectGit(base, "stage", [])).rejects.toMatchObject({ status: 400 });
    await mutateProjectGit(base, "stage", ["folder/a.txt", "folder/b.txt", "folder/new.txt"]);
    expect(run("diff", "--cached", "--name-only").trim()).toBe(
      "folder/a.txt\nfolder/b.txt\nfolder/new.txt",
    );
    await writeFile(join(base, "folder/a.txt"), "partially staged");
    await mutateProjectGit(base, "unstage", ["folder/a.txt", "folder/b.txt", "folder/new.txt"]);
    expect(run("diff", "--cached")).toBe("");
    expect(await readFile(join(base, "folder/a.txt"), "utf8")).toBe("partially staged");
    expect(await readFile(join(base, "folder/new.txt"), "utf8")).toBe("new");
    expect(await readFile(join(base, "outside.txt"), "utf8")).toBe("outside");
    expect((await projectGit(base)).changes.find((c) => c.path === "folder/b.txt").worktree).toBe(
      "D",
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("githubRepositoryFromRemote accepts GitHub remotes and rejects the rest", () => {
  const cases = [
    ["https://github.com/Sdju/projector.git", "Sdju/projector"],
    ["https://github.com/Sdju/projector", "Sdju/projector"],
    ["git@github.com:Sdju/projector.git", "Sdju/projector"],
    ["ssh://git@github.com/Sdju/projector.git", "Sdju/projector"],
    ["ssh://git@github.com:22/Sdju/projector", "Sdju/projector"],
    ["git://github.com/Sdju/projector.git", "Sdju/projector"],
    ["https://github.com/Sdju/projector/", "Sdju/projector"],
    ["ssh://git@ssh.github.com:443/Sdju/projector.git", "Sdju/projector"],
    ["https://gitlab.com/Sdju/projector.git", null],
    ["git@gitlab.com:Sdju/projector.git", null],
    ["git@github.com:owner/../escape", null],
    ["", null],
  ];
  for (const [remote, expected] of cases)
    expect(githubRepositoryFromRemote(remote), remote).toBe(expected);
});

test("projectHostedRepository('github') reads a local project's GitHub origin", async () => {
  const base = await mkdtemp(join(tmpdir(), "projector-remote-"));
  const run = (...args) => execFileSync("git", ["-C", base, ...args], { encoding: "utf8" });
  try {
    run("init", "-q");
    expect(await projectHostedRepository(base, "github")).toBe(null);
    run("remote", "add", "origin", "git@github.com:Sdju/projector.git");
    expect(await projectHostedRepository(base, "github")).toBe("Sdju/projector");
    run("remote", "set-url", "origin", "https://gitlab.com/Sdju/projector.git");
    expect(await projectHostedRepository(base, "github")).toBe(null);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("chat images retain the streamed version across edits, deletion and a cold history read", async () => {
  const { registerAgentBackend, unregisterAgentBackend } =
    await import("../modules/agent/index.ts");
  const { historyDatabase, closeHistoryStore, saveHistory } =
    await import("../modules/agent/history-store.ts");
  await withWorkspaceApi(async ({ base, route, directory, imagePath }) => {
    const file = join(directory, "logo one.svg");
    const endpoint = route + "/asset?path=logo+one.svg";
    const read = async (suffix) => (await fetch(endpoint + suffix)).text();
    const backend = "snapshot-test";
    registerAgentBackend(
      {
        id: backend,
        label: backend,
        async run({ emit, message }) {
          for (const text of JSON.parse(message)) emit("text", { text });
          emit("done", {});
        },
      },
      { asDefault: false },
    );
    const capture = async (assistantId, chunks) => {
      const response = await fetch(base + "/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({
          backend,
          projectId: "workspace-test",
          assistantId,
          message: JSON.stringify(chunks),
        }),
      });
      expect(await response.text()).toContain("event: done");
    };
    try {
      await writeFile(file, "<svg>first</svg>");
      await capture("one", ["![logo](./logo%20", "one.svg)"]);
      await writeFile(file, "<svg>second</svg>");
      await capture("two", ['<Card>\n<Image alt="logo" src="logo one.svg"', " />\n</Card>"]);
      await capture("three", ["![logo](<logo one.svg>)"]);
      await capture("skip", [
        '<Image src="logo one.svg" live />\n\n```md\n![logo](<logo one.svg>)\n```',
      ]);
      const rows = historyDatabase()
        .prepare("SELECT turn,hash FROM chat_images ORDER BY turn")
        .all();
      expect(rows.map((r) => r.turn)).toEqual(["one", "three", "two"]);
      expect(new Set(rows.map((r) => r.hash)).size).toBe(2);
      expect(
        (await readdir(join(directory, "projector/artifacts/objects"), { recursive: true })).filter(
          (x) => x.length > 2,
        ),
      ).toHaveLength(2);
      expect(await read("")).toBe("<svg>second</svg>");
      await rm(file);
      closeHistoryStore();
      expect(await read("&turn=one")).toBe("<svg>first</svg>");
      expect(await read("&turn=two")).toBe("<svg>second</svg>");
      expect(await read("&turn=three")).toBe("<svg>second</svg>");
      saveHistory("c", [{ id: "dynamic", role: "assistant", text: "", tools: [] }]);
      const external = route + "/external-asset?turn=dynamic&path=" + encodeURIComponent(imagePath);
      const first = await (await fetch(external)).text();
      expect(first).toContain("<svg");
      await writeFile(imagePath, "<svg>changed</svg>");
      expect(await (await fetch(external)).text()).toBe(first);
      const { pruneChatImages } = await import("../modules/agent/image-cleanup.ts");
      const { deleteHistory } = await import("../modules/agent/history-store.ts");
      const turn = (id) => ({ id, role: "assistant", text: "", tools: [] });
      saveHistory("original", [turn("one"), turn("two")]);
      saveHistory("fork", [turn("two")]);
      deleteHistory("original");
      saveHistory("restored", [turn("one")]);
      const later = Date.now() + 2 * 86400000;
      pruneChatImages(historyDatabase(), later);
      expect(
        historyDatabase()
          .prepare("SELECT turn FROM chat_images ORDER BY turn")
          .all()
          .map((r) => r.turn),
      ).toEqual(["dynamic", "one", "two"]);
      expect(await read("&turn=two")).toBe("<svg>second</svg>");
      deleteHistory("fork");
      pruneChatImages(historyDatabase(), later + 7200000);
      const second = rows.find((r) => r.turn === "two").hash;
      await expect(
        readFile(
          join(directory, "projector/artifacts/objects", second.slice(0, 2), second.slice(2)),
        ),
      ).rejects.toMatchObject({ code: "ENOENT" });
      const hash = rows.find((r) => r.turn === "one").hash;
      await rm(join(directory, "projector/artifacts/objects", hash.slice(0, 2), hash.slice(2)));
      await writeFile(file, "<svg>third</svg>");
      expect((await fetch(endpoint + "&turn=one")).status).toBe(410);
    } finally {
      unregisterAgentBackend(backend);
      closeHistoryStore();
    }
  });
});
