import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";

import { secretPath } from "./jobs-diff.ts";

const BASE_REF = "refs/worktree/projector-base";
const run = promisify(execFile);
const WORKTREE_ID = /^[0-9a-f]{8}$/;
const IDENTITY = {
  GIT_AUTHOR_NAME: "Projector",
  GIT_AUTHOR_EMAIL: "projector@localhost",
  GIT_COMMITTER_NAME: "Projector",
  GIT_COMMITTER_EMAIL: "projector@localhost",
};

export interface AgentWorktree {
  id: string;
  branch: string;
}

export interface WorktreeStatus extends AgentWorktree {
  /** Files that differ from the project's HEAD when the copy was made. */
  changed: number;
}

const rawGit = async (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  (await run("git", args, { cwd, env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 }))
    .stdout;

const git = async (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  (await rawGit(cwd, args, env)).trim();

const gitFailure = (error: unknown): string => {
  const { stderr, message } = error as { stderr?: string; message?: string };
  return (stderr || message || "git завершился с ошибкой").trim();
};

const branchOf = (id: string) => `projector/${id}`;
export function projectWorktreeScope(projectId: string): { root: string; prefix: string } {
  return { root: join(dataDir(), "worktrees"), prefix: `${projectId}-` };
}

const folderOf = (projectId: string, id: string) => {
  const { root, prefix } = projectWorktreeScope(projectId);
  return join(root, `${prefix}${id}`);
};

/** Where a project folder lies inside its repository, so the copy can be entered at the same place. */
async function layout(projectPath: string): Promise<{ root: string; inside: string }> {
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
  const id = randomBytes(4).toString("hex");
  const folder = folderOf(projectId, id);
  await mkdir(join(dataDir(), "worktrees"), { recursive: true, mode: 0o700 });
  try {
    await git(root, ["worktree", "add", "-b", branchOf(id), folder, "HEAD"]);
    await git(folder, ["update-ref", BASE_REF, "HEAD"]);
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
  const { inside } = await layout(projectPath);
  const folder = folderOf(projectId, id);
  try {
    await stat(folder);
  } catch {
    throw new Error("Изолированная копия уже удалена");
  }
  return join(folder, inside);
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
  const untracked = await rawGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return {
    id,
    branch: branchOf(id),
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

async function commitCopy(copy: string, main: string, message: string) {
  const target = await git(main, ["rev-parse", "HEAD"]);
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

/**
 * Brings the copy's changes into the project: they are committed on the copy's branch and merged
 * into the branch the project is on. A merge that cannot go through is undone and reported.
 */
export async function mergeWorktree(
  projectId: string,
  id: string,
  projectPath: string,
): Promise<{ merged: boolean; message: string }> {
  const cwd = await worktreeCwd(projectId, id, projectPath);
  const copy = (await layout(cwd)).root;
  const main = (await layout(projectPath)).root;
  if ((await git(copy, ["branch", "--show-current"])) !== branchOf(id))
    throw new Error("Ветка изолированной копии изменилась");
  const revision = await commitCopy(copy, main, "Изменения агента из изолированной копии");
  const ahead = Number(await git(main, ["rev-list", "--count", `HEAD..${revision}`]));
  if (!ahead) {
    await removeWorktree(projectId, id, projectPath);
    return { merged: false, message: "В копии нет изменений: она удалена" };
  }
  try {
    await git(main, ["merge", "--no-edit", revision], IDENTITY);
  } catch (error) {
    await git(main, ["merge", "--abort"]).catch(() => undefined);
    throw new Error(`Слить не удалось, проект не изменён: ${gitFailure(error)}`);
  }
  await removeWorktree(projectId, id, projectPath);
  return { merged: true, message: "Изменения влиты в проект, копия удалена" };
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
  const branch = (await git(source, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  if (!branch.startsWith("projector/"))
    throw new Error("Форк доступен только изолированной копии Projector");
  const revision = await commitCopy(source, main, "Состояние перед форком");
  const id = randomBytes(4).toString("hex");
  const folder = folderOf(projectId, id);
  await mkdir(join(dataDir(), "worktrees"), { recursive: true, mode: 0o700 });
  try {
    await git(main, ["worktree", "add", "-b", branchOf(id), folder, revision]);
    await git(folder, ["update-ref", BASE_REF, "HEAD"]);
  } catch (error) {
    throw new Error(`Не удалось создать форк копии: ${gitFailure(error)}`);
  }
  return { id, branch: branchOf(id), cwd: join(folder, inside) };
}

/** Deletes the copy and its branch together with everything the agent did in it. */
export async function removeWorktree(
  projectId: string,
  id: string,
  projectPath: string,
): Promise<void> {
  if (!WORKTREE_ID.test(id)) throw new Error("Некорректная изолированная копия");
  const { root } = await layout(projectPath);
  await git(root, ["worktree", "remove", "--force", folderOf(projectId, id)]).catch(
    () => undefined,
  );
  await git(root, ["branch", "-D", branchOf(id)]).catch(() => undefined);
}
