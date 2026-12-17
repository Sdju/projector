import { afterEach, expect, onTestFinished, test, vi } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { os } from "../../core/modules/os/index.ts";
import { defaultFilesExclude } from "../../core/modules/workspace/index.ts";
import { findProjectPaths, searchProject, withFilesExclude } from "../modules/workspace/index.ts";

/** Ripgrep is not installed: spawning it fails the way a missing binary does. */
function withoutRipgrep() {
  const missing = Object.assign(new Error("spawn rg ENOENT"), { code: "ENOENT" });
  const spy = vi.spyOn(os.tools, "searchFiles").mockRejectedValue(missing);
  onTestFinished(() => spy.mockRestore());
  return spy;
}

async function project() {
  const root = await mkdtemp(join(tmpdir(), "projector-search-local-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, "node_modules", "dep"), { recursive: true });
  await writeFile(
    join(root, "src", "code.ts"),
    'const word = "Привет [world]";\nconst Other = 1;\n',
  );
  await writeFile(join(root, "src", "block.ts"), "alpha\nbeta\ngamma\n");
  await writeFile(join(root, "node_modules", "dep", "index.js"), "[world]\n");
  await writeFile(join(root, "binary"), Buffer.from([0x5b, 0, 0x5d]));
  return root;
}

afterEach(() => vi.restoreAllMocks());

test("search works without ripgrep in a plain folder", async () => {
  await withFilesExclude(defaultFilesExclude(), async () => {
    const spy = withoutRipgrep();
    const root = await project();
    const outside = await mkdtemp(join(tmpdir(), "projector-search-outside-"));
    onTestFinished(() => rm(outside, { recursive: true, force: true }));
    await writeFile(join(outside, "secret.txt"), "[world]\n");
    await symlink(join(outside, "secret.txt"), join(root, "link.txt"));

    const literal = await searchProject(root, "[WORLD]");
    expect(literal.hits.map((hit) => [hit.path, hit.line, hit.column])).toStrictEqual([
      ["src/code.ts", 1, 22],
    ]);
    expect(literal.hits[0].matches).toStrictEqual([{ start: 21, end: 28 }]);
    expect((await searchProject(root, "[WORLD]", { caseSensitive: true })).hits).toStrictEqual([]);
    expect((await searchProject(root, "other", { wholeWord: true })).hits).toHaveLength(1);
    expect((await searchProject(root, "ther", { wholeWord: true })).hits).toStrictEqual([]);
    expect((await searchProject(root, "Прив", { wholeWord: true })).hits).toStrictEqual([]);
    expect((await searchProject(root, "Привет", { wholeWord: true })).hits).toHaveLength(1);
    await writeFile(join(root, "src", "crlf.ts"), "alpha;\r\nbeta;\r\n");
    expect((await searchProject(root, "alpha;$", { regex: true })).hits).toHaveLength(1);
    await writeFile(join(root, "src", "many.ts"), `${"another ".repeat(25)}other\n`);
    expect(
      (await searchProject(root, "other", { wholeWord: true })).hits.map((hit) => hit.path),
    ).toStrictEqual(["src/code.ts", "src/many.ts"]);
    expect((await searchProject(root, "^const (\\w+)", { regex: true })).hits).toHaveLength(2);
    const block = await searchProject(root, "alpha\nbeta");
    expect(block.hits.map((hit) => [hit.path, hit.line])).toStrictEqual([["src/block.ts", 1]]);
    await expect(searchProject(root, "(", { regex: true })).rejects.toMatchObject({ status: 400 });
    expect(spy).toHaveBeenCalled();
  });
});

test("search without ripgrep honours .gitignore and skips deleted tracked files", async () => {
  await withFilesExclude(defaultFilesExclude(), async () => {
    withoutRipgrep();
    const root = await project();
    await writeFile(join(root, ".gitignore"), "ignored.txt\n");
    await writeFile(join(root, "ignored.txt"), "needle\n");
    await writeFile(join(root, "kept.txt"), "needle\n");
    await writeFile(join(root, "gone.txt"), "needle\n");
    execFileSync("git", ["-C", root, "init", "-q"]);
    execFileSync("git", ["-C", root, "add", "gone.txt"]);
    await rm(join(root, "gone.txt"));
    expect((await searchProject(root, "needle")).hits.map((hit) => hit.path)).toStrictEqual([
      "kept.txt",
    ]);
    expect((await findProjectPaths(root, "gone")).map((item) => item.path)).toStrictEqual([]);
  });
});

test("quick open lists files without ripgrep", async () => {
  await withFilesExclude(defaultFilesExclude(), async () => {
    withoutRipgrep();
    const root = await project();
    const exec = vi.spyOn(os.tools, "execFile");
    expect((await findProjectPaths(root, "code")).map((item) => item.path)).toStrictEqual([
      "src/code.ts",
    ]);
    expect((await findProjectPaths(root, "index")).map((item) => item.path)).toStrictEqual([]);
    // No second Git process should keep this plain directory open after the fallback.
    const listings = exec.mock.calls.filter(
      ([command, args]) => command === "git" && args.includes("ls-files"),
    );
    expect(listings).toHaveLength(1);
    expect(listings[0][1]).toContain("--cached");
  });
});

test("the agent search falls back to Node when the shell cannot find rg", async () => {
  const { searchProject: agentSearch } =
    await import("../modules/agents/projector/modules/tools/projector-files.ts");
  const spy = vi
    .spyOn(os.tools, "runBash")
    .mockResolvedValue({ stdout: "", stderr: "bash: rg: command not found", exitCode: 127 });
  onTestFinished(() => spy.mockRestore());
  const root = await project();
  await writeFile(join(root, ".env"), "Other=secret\n");
  await writeFile(join(root, "server.pem"), "Other\n");
  const found = await agentSearch(root, "Other");
  expect(found).toMatchObject({ exitCode: 0, text: "src/code.ts:2:const Other = 1;" });
  // Smart case: a lowercase query matches both spellings, a capital one only its own.
  expect((await agentSearch(root, "other", "src")).text).toBe("src/code.ts:2:const Other = 1;");
  expect(await agentSearch(root, "OTHER")).toMatchObject({ exitCode: 1, text: "" });
  // A query that is not a valid regular expression is searched as plain text.
  expect((await agentSearch(root, "[world")).text).toContain("src/code.ts:1:");
  // Honours .gitignore in git repos and stops when aborted.
  await writeFile(join(root, ".gitignore"), "ignored.ts\n");
  await writeFile(join(root, "ignored.ts"), "Other\n");
  execFileSync("git", ["-C", root, "init", "-q"]);
  expect((await agentSearch(root, "Other")).text).toBe("src/code.ts:2:const Other = 1;");
  const aborted = new AbortController();
  aborted.abort();
  expect(await agentSearch(root, "Other", ".", aborted.signal)).toMatchObject({
    exitCode: 1,
    text: "",
  });
  // Falls back when bash itself is missing (e.g. Windows without Git Bash).
  spy.mockRejectedValueOnce(new Error("Не найден Bash"));
  expect((await agentSearch(root, "Other")).text).toBe("src/code.ts:2:const Other = 1;");
});
