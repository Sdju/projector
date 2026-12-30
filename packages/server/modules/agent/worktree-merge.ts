import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import type { WorkflowContext } from "@ai-projector/core/modules/workflows/index.ts";
import { secretPath } from "./jobs-diff.ts";
import { git, rawGit, IDENTITY, branchName, head, dirty, sameWorktree } from "./worktree-git.ts";

export interface MergeInput {
  worktreeId: string;
  source: { branch: string; sha: string };
  target: { branch: string; sha: string };
  conflicts: string[];
  resumed: boolean;
}
export type MergeResult = { merged: boolean; removed: boolean; message: string };
export interface MergePolicy {
  builtin: boolean;
  checkOwner?: () => void;
  run(
    projectId: string,
    cwd: string,
    input: MergeInput,
    apply: (ctx: WorkflowContext, report?: string) => Promise<MergeResult>,
  ): Promise<MergeResult>;
}

export const unresolvedPaths = async (cwd: string) =>
  (await rawGit(cwd, ["diff", "--name-only", "--diff-filter=U", "-z"])).split("\0").filter(Boolean);

export async function checkMain(main: string) {
  const dir = await git(main, ["rev-parse", "--absolute-git-dir"]);
  if (
    [
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-apply",
      "rebase-merge",
      "sequencer",
    ].some((name) => existsSync(join(dir, name))) ||
    (await dirty(main))
  )
    throw new Error("Сохраните изменения и завершите текущую операцию Git в проекте");
}

async function verify(cwd: string, base: string) {
  if ((await unresolvedPaths(cwd)).length)
    throw new Error("Остались конфликты. Исправьте файлы и выполните git add");
  if (
    (await git(cwd, ["diff", "--name-only"])) ||
    (await git(cwd, ["ls-files", "--others", "--exclude-standard"]))
  )
    throw new Error("Есть изменения вне индекса. Проверьте git status");
  const tree = await git(cwd, ["write-tree"]);
  const paths = await rawGit(cwd, ["diff", "--name-only", "--no-renames", "-z", base, tree]);
  if (paths.split("\0").some(secretPath))
    throw new Error("Результат содержит файлы, скрытые от ревью");
  try {
    await git(cwd, ["diff", "--check", base, tree]);
  } catch (error) {
    const detail = String((error as { stdout?: string }).stdout ?? "").slice(0, 1500);
    throw new Error("Проверьте маркеры конфликтов и пробелы (git diff --check). " + detail);
  }
  return { tree, files: paths.split("\0").filter(Boolean).length };
}

export async function withMergeCopy(
  projectId: string,
  main: string,
  input: Pick<MergeInput, "worktreeId" | "source" | "target">,
  fast: boolean,
  policy: MergePolicy | undefined,
  publish: (candidate: string, signal?: AbortSignal) => Promise<MergeResult>,
) {
  const { worktreeId: id, source, target } = input;
  const base = target.sha;
  const revision = source.sha;
  const root = join(dataDir(), "merges");
  await mkdir(root, { recursive: true, mode: 0o700 });
  // A retry (including after a server restart) can pick up an unfinished merge.
  // Never trust the directory name alone or delete a previous attempt.
  let cwd = join(root, [id, base.slice(0, 12), revision.slice(0, 12)].join("-"));
  const initial = fast ? revision : base;
  async function resumable() {
    return (
      !!policy &&
      !fast &&
      (await realpath(cwd)) === join(await realpath(root), basename(cwd)) &&
      (await sameWorktree(main, cwd, "")) &&
      (await head(cwd)) === base &&
      (await git(cwd, ["rev-parse", "--verify", "MERGE_HEAD"])) === revision
    );
  }
  const resumed = existsSync(cwd) && (await resumable().catch(() => false));
  if (!resumed && existsSync(cwd)) cwd += "-" + randomBytes(6).toString("hex");
  if (!resumed) await git(main, ["worktree", "add", "--detach", cwd, initial]);
  let keep = resumed;
  try {
    let conflicts: string[] = resumed ? await unresolvedPaths(cwd) : [];
    if (!fast && !resumed) {
      try {
        await git(
          cwd,
          ["-c", "rerere.enabled=false", "merge", "--no-ff", "--no-commit", revision],
          IDENTITY,
        );
      } catch (error) {
        conflicts = await unresolvedPaths(cwd);
        if (!conflicts.length) throw error;
      }
    }
    if (conflicts.some(secretPath)) throw new Error("Конфликт в файле, скрытом от ревью");
    const original = resumed || conflicts.length ? undefined : await git(cwd, ["write-tree"]);
    if (!policy && conflicts.length)
      throw new Error("Конфликт, проект не изменён: " + conflicts.join(", "));
    // Capture Git's automatic result before the resolver can modify the index.
    const automatic = resumed
      ? undefined
      : (original ??
        (await git(cwd, ["rev-parse", "--verify", "AUTO_MERGE^{tree}"]).catch(() => undefined)));
    keep = !!policy;
    return await (policy
      ? policy.run(projectId, cwd, { ...input, conflicts, resumed }, apply)
      : apply());

    async function apply(ctx?: WorkflowContext, report?: string) {
      const check = () => verify(cwd, base);
      const { tree, files } = ctx
        ? await ctx.step("merge-verify", check, { label: "Проверка результата" })
        : await check();
      if (tree !== original) {
        if (fast || !ctx) throw new Error("Результат слияния изменился");
        const details = [
          `${source.branch} → ${target.branch}`,
          resumed
            ? "Продолжение сохранённого слияния."
            : `Файлов с конфликтами: ${conflicts.length}.`,
          files
            ? `Изменено файлов относительно цели: ${files}.`
            : "Дерево целевой ветки не изменится.",
          "Конфликтов в индексе нет. git diff --check прошёл.",
        ];
        if (automatic) {
          const resolved = new Set(conflicts);
          const paths = await rawGit(cwd, [
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            automatic,
            tree,
          ]);
          const extra = paths.split("\0").filter((path) => path && !resolved.has(path));
          if (extra.length)
            details.push(
              `Вне конфликтов исправлено файлов: ${extra.length}. ${extra
                .filter((path) => !secretPath(path))
                .slice(0, 3)
                .map((path) => JSON.stringify(path))
                .join(", ")
                .slice(0, 180)}`,
            );
        }
        if (report) details.push("", report);
        details.push("", `Полный diff по запросу: git diff ${base} ${tree}`);
        const answer = await ctx.ask({
          id: "merge-apply",
          confirm: true,
          label: "Применение решения",
          prompt: details.join("\n"),
          options: [
            { id: "apply", label: "Применить решение" },
            { id: "cancel", label: "Отменить слияние" },
          ],
        });
        if (answer !== "apply") throw new Error("Слияние отменено");
      }
      ctx?.signal.throwIfAborted();
      if (
        !tree ||
        (await head(cwd)) !== initial ||
        (await branchName(cwd)) ||
        (await git(cwd, ["write-tree"])) !== tree
      )
        throw new Error("Результат слияния изменился");
      if (!fast)
        await git(cwd, ["commit", "-m", `Merge ${source.branch} into ${target.branch}`], IDENTITY);
      const candidate = await head(cwd);
      if (
        (await git(cwd, ["rev-parse", "HEAD^{tree}"])) !== tree ||
        (!fast &&
          (await git(cwd, ["show", "-s", "--format=%P", "HEAD"])) !== base + " " + revision) ||
        (await dirty(cwd))
      )
        throw new Error("После коммита результат слияния изменился");
      const result = await publish(candidate, ctx?.signal);
      keep = false;
      return result;
    }
  } catch (error) {
    if (
      keep &&
      fast &&
      (await head(cwd).catch(() => null)) === initial &&
      (await git(cwd, ["status", "--porcelain", "--ignored"]).catch(() => null)) === ""
    )
      keep = false;
    if (keep)
      throw new Error(
        (error instanceof Error ? error.message : String(error)) +
          " Проверочная копия сохранена: " +
          cwd,
      );
    throw error;
  } finally {
    if (!keep)
      await git(main, ["worktree", "remove", ...(policy ? [] : ["--force"]), cwd]).catch(
        () => undefined,
      );
  }
}
