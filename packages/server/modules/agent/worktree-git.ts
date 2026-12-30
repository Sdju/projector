import { realpath } from "node:fs/promises";
import { os } from "@ai-projector/core/modules/os/index.ts";
export const rawGit = async (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  (
    await os.tools.execFile("git", args, {
      cwd,
      env: { ...process.env, ...env },
      maxBuffer: 16 * 1024 * 1024,
    })
  ).stdout;

export const git = async (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  (await rawGit(cwd, args, env)).trim();

export const IDENTITY = {
  GIT_AUTHOR_NAME: "Projector",
  GIT_AUTHOR_EMAIL: "projector@localhost",
  GIT_COMMITTER_NAME: "Projector",
  GIT_COMMITTER_EMAIL: "projector@localhost",
};

export const head = (cwd: string) => git(cwd, ["rev-parse", "HEAD"]);
export const branchName = (cwd: string) => git(cwd, ["branch", "--show-current"]);
export const dirty = (cwd: string, ignored = false) =>
  git(cwd, [
    "status",
    "--porcelain",
    "--ignore-submodules=none",
    ...(ignored ? ["--ignored", "-unormal"] : ["-uall"]),
  ]);

export const commonDir = async (cwd: string) =>
  realpath(await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
export async function sameWorktree(main: string, folder: string, branch: string) {
  return (
    (await commonDir(main)) === (await commonDir(folder)) &&
    (await branchName(folder)) === branch &&
    (await realpath(await git(folder, ["rev-parse", "--show-toplevel"]))) ===
      (await realpath(folder))
  );
}
