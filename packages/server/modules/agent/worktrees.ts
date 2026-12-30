import { jobDiff, secretPath } from "./jobs-diff.ts";
import {
  git,
  rawGit,
  IDENTITY,
  head,
  branchName,
  dirty,
  commonDir,
  sameWorktree,
} from "./worktree-git.ts";
import { checkMain, withMergeCopy, type MergePolicy } from "./worktree-merge.ts";
import { randomBytes } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";

import { registerCopy, forgetCopy, copyRecords } from "./worktree-registry.ts";
import { hotState } from "../hot-state/index.ts";

export const BASE_REF = "refs/worktree/projector-base";
const WORKTREE_ID = /^[0-9a-f]{8}$/;
export interface AgentWorktree {
  id: string;
  branch: string;
}

export interface WorktreeStatus extends AgentWorktree {
  /** Files that differ from the project's HEAD when the copy was made. */
  changed: number;
  target?: string;
  pinned?: boolean;
}

export { git, rawGit } from "./worktree-git.ts";
const gitFailure = (error: unknown): string => {
  const { stderr, message } = error as { stderr?: string; message?: string };
  return (stderr || message || "git завершился с ошибкой").trim();
};

export const branchOf = (id: string) => `projector/${id}`;
export function projectWorktreeScope(projectId: string): { root: string; prefix: string } {
  return { root: join(dataDir(), "worktrees"), prefix: `${projectId}-` };
}

export const folderOf = (projectId: string, id: string) => {
  const { root, prefix } = projectWorktreeScope(projectId);
  return join(root, `${prefix}${id}`);
};

/** Where a project folder lies inside its repository, so the copy can be entered at the same place. */
export async function layout(projectPath: string): Promise<{ root: string; inside: string }> {
  let root: string;
  try {
    root = await git(projectPath, ["rev-parse", "--show-toplevel"]);
  } catch {
    throw new Error("Изолированная копия работает только в git-проекте");
  }
  return { root, inside: relative(root, projectPath) };
}

/** A separate copy of the project (a git worktree on its own branch) for one agent chat to work in. */
export async function createWorktree(
  projectId: string,
  projectPath: string,
): Promise<AgentWorktree & { cwd: string }> {
  const { root, inside } = await layout(projectPath);
  try {
    await git(root, ["rev-parse", "--verify", "-q", "HEAD"]);
  } catch {
    throw new Error(
      "В git-репозитории нет ни одного коммита: сначала сделайте коммит, потом копия",
    );
  }
  return addCopy(projectId, root, inside, "HEAD");
}
async function addCopy(projectId: string, root: string, inside: string, revision: string) {
  const target = await branchName(root);
  const id = randomBytes(4).toString("hex");
  const folder = folderOf(projectId, id);
  await mkdir(join(dataDir(), "worktrees"), { recursive: true, mode: 0o700 });
  try {
    await git(root, ["worktree", "add", "-b", branchOf(id), folder, revision]);
    await git(folder, ["update-ref", BASE_REF, "HEAD"]);
    registerCopy(projectId, id, target);
  } catch (error) {
    throw new Error(`Не удалось создать копию проекта: ${gitFailure(error)}`);
  }
  return { id, branch: branchOf(id), cwd: join(folder, inside) };
}

/** The folder an agent works in for this copy; the identifier comes from a client, so it is checked. */
export async function worktreeCwd(
  projectId: string,
  id: string,
  projectPath: string,
): Promise<string> {
  if (!WORKTREE_ID.test(id)) throw new Error("Некорректная изолированная копия");
  const { root, inside } = await layout(projectPath);
  const folder = folderOf(projectId, id);
  try {
    await stat(folder);
  } catch {
    throw new Error("Изолированная копия уже удалена");
  }
  if (!(await sameWorktree(root, folder, branchOf(id))))
    throw new Error("Папка или ветка изолированной копии изменилась");
  return join(folder, inside);
}

export async function worktreeDiff(projectId: string, id: string, path: string) {
  const { root } = await layout(await worktreeCwd(projectId, id, path));
  const base = await git(root, ["rev-parse", "--verify", BASE_REF]);
  return jobDiff(root, 200_000, base);
}

export async function worktreeStatus(
  projectId: string,
  id: string,
  projectPath: string,
): Promise<WorktreeStatus> {
  const cwd = await worktreeCwd(projectId, id, projectPath);
  const { root } = await layout(cwd);
  // Older copies have no private base ref. Compare those with the common ancestor.
  const base = await git(root, ["rev-parse", "--verify", BASE_REF]).catch(async () =>
    git(root, ["merge-base", "HEAD", await git(projectPath, ["rev-parse", "HEAD"])]),
  );
  const tracked = await rawGit(root, ["diff", "--name-only", "-z", base, "--"]);
  const record = copyRecords(projectId).find((row) => row.id === id);
  const untracked = await rawGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return {
    id,
    branch: branchOf(id),
    ...(record ? { target: record.target, pinned: !!record.pinned } : {}),
    changed: new Set((tracked + untracked).split("\0").filter(Boolean)).size,
  };
}

/** A hidden path can enter history even if a later commit removes it. */
async function checkedHead(copy: string, target: string) {
  const head = await git(copy, ["rev-parse", "HEAD"]);
  const history = await rawGit(copy, [
    "log",
    "--format=",
    "--name-only",
    "--no-renames",
    "--diff-merges=first-parent",
    "-z",
    target + ".." + head,
    "--",
  ]);
  if (history.split("\0").some(secretPath))
    throw new Error("История копии содержит изменения файлов, скрытых от ревью");
  return head;
}

async function commitCopy(copy: string, target: string, message: string) {
  const head = await checkedHead(copy, target);
  const status = await rawGit(copy, ["status", "--porcelain=v1", "--no-renames", "-uall", "-z"]);
  if (!status) return head;
  if (status.split("\0").some((entry) => secretPath(entry.slice(3))))
    throw new Error("В копии есть изменения файлов, скрытых от ревью");
  await git(copy, ["add", "-A"]);
  const staged = await rawGit(copy, ["diff", "--cached", "--name-only", "--no-renames", "-z"]);
  if (staged.split("\0").some(secretPath))
    throw new Error("В индекс попали файлы, скрытые от ревью");
  if (!staged) return head;
  await git(copy, ["commit", "-m", message], IDENTITY);
  // Hooks can change the index during commit. Use only the verified revision.
  return checkedHead(copy, target);
}

const applying = hotState("projectorMergeLocks", () => new Set<string>());

export async function mergeWorktree(
  projectId: string,
  id: string,
  projectPath: string,
  policy?: MergePolicy,
  onRemoved?: () => Promise<void>,
) {
  await worktreeCwd(projectId, id, projectPath);
  const copy = folderOf(projectId, id);
  const { root: main } = await layout(projectPath);
  const branch = branchOf(id);
  const target = await branchName(main);
  const record = () => copyRecords(projectId).find((row) => row.id === id);
  const original = record();
  if (original?.pinned) throw new Error("Сначала открепите копию");
  if (!target || (original && original.target !== target))
    throw new Error(
      "Целевая ветка изменилась. Вернитесь на исходную ветку: " +
        (original?.target || "detached HEAD"),
    );
  await checkMain(main);
  const base = await head(main);
  const revision = await commitCopy(copy, base, "Изменения агента из изолированной копии");
  const ancestor = await git(main, ["merge-base", base, revision]);
  const merged = ancestor !== revision;
  const fast = ancestor === base;
  if (!merged) return finish();
  if (fast && (!policy || policy.builtin)) {
    await git(main, ["diff", "--check", base, revision]);
    return publish(revision);
  }
  const source = { branch, sha: revision };
  const input = { worktreeId: id, source, target: { branch: target, sha: base } };
  return withMergeCopy(projectId, main, input, fast, policy, publish);

  async function publish(candidate: string, signal?: AbortSignal) {
    const repo = await commonDir(main);
    if (applying.has(repo)) throw new Error("В проекте уже применяется другое слияние");
    applying.add(repo);
    try {
      await checkMain(main);
      if (
        (await branchName(main)) !== target ||
        (await head(main)) !== base ||
        (await branchName(copy)) !== branch ||
        (await head(copy)) !== revision ||
        (await dirty(copy)) ||
        record()?.pinned
      )
        throw new Error("Ветка или копия изменилась. Повторите слияние");
      signal?.throwIfAborted();
      policy?.checkOwner?.();
      await git(main, ["merge", "--ff-only", "--no-overwrite-ignore", candidate], IDENTITY);
      if ((await head(main)) !== candidate) throw new Error("Проверьте HEAD после слияния");
    } finally {
      applying.delete(repo);
    }
    return finish();
  }
  async function finish() {
    const summary = merged ? "Изменения влиты в проект" : "В копии нет новых коммитов";
    // Hooks may create new files or move HEAD. Preserve everything outside the reviewed revision.
    if ((await head(copy)) !== revision || (await dirty(copy, true))) {
      return {
        merged,
        removed: false,
        message:
          summary + ". Папка и ветка сохранены из-за локальных изменений или игнорируемых файлов.",
      };
    }
    try {
      await removeWorktree(projectId, id, projectPath, false);
    } catch (error) {
      throw new Error(summary + ". Очистка не завершена: " + gitFailure(error));
    }
    await onRemoved?.();
    return { merged, removed: true, message: summary + ", копия удалена" };
  }
}

/**
 * A second copy that starts from what a running job's copy has right now: its dirty work is
 * committed on the copy's own branch and the fork branches off it. The source copy stays as is.
 */
export async function forkWorktree(
  projectId: string,
  projectPath: string,
  sourceCwd: string,
): Promise<AgentWorktree & { cwd: string }> {
  const source = (await layout(sourceCwd)).root;
  const { root: main, inside } = await layout(projectPath);
  const branch = await branchName(source);
  if (!branch.startsWith("projector/"))
    throw new Error("Форк доступен только изолированной копии Projector");
  const revision = await commitCopy(source, await head(main), "Состояние перед форком");
  return addCopy(projectId, main, inside, revision);
}

/** Deletes the copy and its branch together with everything the agent did in it. */
export async function removeWorktree(
  projectId: string,
  id: string,
  projectPath: string,
  force = true,
): Promise<void> {
  if (!WORKTREE_ID.test(id)) throw new Error("Некорректная изолированная копия");
  const { root } = await layout(projectPath);
  if (copyRecords(projectId).find((item) => item.id === id)?.pinned)
    throw new Error("Сначала открепите копию");
  const folder = folderOf(projectId, id);
  if ((await branchName(folder)) !== branchOf(id))
    throw new Error("Ветка изолированной копии изменилась");
  const head = await git(folder, ["rev-parse", "HEAD"]);
  await git(root, ["worktree", "remove", ...(force ? ["--force"] : []), folder]);
  try {
    await git(root, ["update-ref", "--no-deref", "-d", "refs/heads/" + branchOf(id), head]);
    forgetCopy(projectId, id);
  } catch (error) {
    throw new Error("Папка удалена, не удалось удалить ветку: " + gitFailure(error));
  }
}
