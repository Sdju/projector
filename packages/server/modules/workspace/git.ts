import { os } from "@ai-projector/core/modules/os/index.ts";
import { environmentForPath, runEnvironmentCommand } from "../environments/index.ts";
import { lstat, realpath } from "node:fs/promises";
import { HttpError } from "../http/index.ts";
import { githubRepositoryFromRemote } from "@ai-projector/core/modules/github/index.ts";
import {
  GITLAB_DEFAULT_INSTANCE,
  gitlabRepositoryFromRemote,
  normalizeGitlabInstance,
  normalizeGitlabProjectPath,
} from "@ai-projector/core/modules/gitlab/index.ts";
import { integrationConfig } from "../integration-store/index.ts";
import { gitlabBaseUrl } from "../gitlab/index.ts";
import { MAX_BYTES, decode, exec, location, pathExcluded, validatePath } from "./paths.ts";
import { isExcludedPath } from "@ai-projector/core/modules/workspace/index.ts";
import { excludePatterns } from "./files-exclude.ts";
import { parseNumstat, type Numstat } from "./git-numstat.ts";
import { mutateProjectEntry, mutationLocation, readProjectFile } from "./files.ts";
import { MAX_TEXT_BYTES } from "@ai-projector/core/modules/workspace/index.ts";
import type {
  FileComparison,
  GitGutter,
  GitOverview,
} from "@ai-projector/core/modules/workspace/index.ts";

export interface GitOptions {
  maxBuffer?: number;
  /** Network operations need more than the read timeout. */
  timeout?: number;
  /** Extra environment for host commands; Docker environments keep their own environment. */
  env?: NodeJS.ProcessEnv;
}

export async function git(
  root: string,
  args: string[],
  options: number | GitOptions = {},
): Promise<string> {
  const settings: GitOptions = typeof options === "number" ? { maxBuffer: options } : options;
  const maxBuffer = settings.maxBuffer ?? 4 * MAX_BYTES;
  const timeout = settings.timeout ?? 10_000;
  const project = await environmentForPath(root);
  if (project)
    return (
      await runEnvironmentCommand(
        project,
        [
          "/usr/bin/git",
          "--literal-pathspecs",
          "-c",
          "core.hooksPath=/dev/null",
          "-C",
          "/workspace",
          ...args,
        ],
        timeout,
      )
    ).stdout;
  return (
    await exec("git", ["--literal-pathspecs", "-C", root, ...args], {
      windowsHide: true,
      maxBuffer,
      timeout,
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        ...settings.env,
      },
    })
  ).stdout;
}
/** Binary output of a read-only Git command; text commands still use `git`. */
export async function gitBytes(root: string, args: string[], maxBuffer = 8 * MAX_BYTES) {
  const project = await environmentForPath(root);
  if (project) throw new HttpError(501, "Изображения из контейнера пока недоступны");
  return (
    await exec("git", ["--literal-pathspecs", "-C", root, ...args], {
      windowsHide: true,
      maxBuffer,
      timeout: 10000,
      encoding: "buffer",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    })
  ).stdout as Buffer;
}
/** `owner/repository` when the project's `origin` points at GitHub, otherwise null. */
export async function projectGithubRepository(root: string): Promise<string | null> {
  const remote = await git(root, ["remote", "get-url", "origin"]).catch(() => "");
  return githubRepositoryFromRemote(remote);
}
/**
 * GitLab instance and project path when the project's `origin` points at GitLab, otherwise null.
 * A self-hosted remote is accepted only for the configured instance; the install prefix of that
 * instance is removed from the path, and credentials of the remote never leave this function.
 */
export async function projectGitlabRepository(
  root: string,
): Promise<{ instance: string; path: string } | null> {
  const remote = await git(root, ["remote", "get-url", "origin"]).catch(() => "");
  const repository = gitlabRepositoryFromRemote(remote);
  if (!repository) return null;
  let configured = GITLAB_DEFAULT_INSTANCE;
  let configuredHost = GITLAB_DEFAULT_INSTANCE;
  let prefix = "";
  try {
    const base = new URL(gitlabBaseUrl((await integrationConfig("gitlab")).settings.url));
    configured = normalizeGitlabInstance(base.origin);
    // SSH and scp remotes carry no web port, so the host alone identifies the same instance.
    configuredHost = normalizeGitlabInstance(base.hostname);
    prefix = base.pathname.replace(/^\/+|\/+$/g, "");
  } catch {
    // An unusable setting must not break local projects: only gitlab.com stays reachable.
  }
  if (
    repository.instance !== configured &&
    repository.instance !== configuredHost &&
    repository.instance !== GITLAB_DEFAULT_INSTANCE
  )
    return null;
  // SSH remotes name the host without the web port; canonical links use the configured instance.
  const instance = repository.instance === configuredHost ? configured : repository.instance;
  let path = repository.path;
  if (
    prefix &&
    (repository.instance === configured || repository.instance === configuredHost) &&
    path.startsWith(`${prefix}/`)
  )
    path = path.slice(prefix.length + 1);
  try {
    return { instance, path: normalizeGitlabProjectPath(path) };
  } catch {
    return null;
  }
}
export async function projectGit(
  root: string,
  options: { summary?: boolean } = {},
): Promise<GitOverview> {
  try {
    await git(root, ["rev-parse", "--show-toplevel"]);
  } catch {
    return { available: false, branch: "", changes: [] };
  }
  const prefix = (await git(root, ["rev-parse", "--show-prefix"])).trim();
  if (options.summary && prefix) return { available: false, branch: "", changes: [] };
  const branch = (
    await git(root, ["symbolic-ref", "--short", "HEAD"]).catch(() =>
      git(root, ["rev-parse", "--short", "HEAD"]),
    )
  ).trim();
  const rows = (
    await git(root, [
      ...(options.summary ? ["-c", "core.fsmonitor=false"] : []),
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--",
      ".",
    ])
  ).split("\0");
  const changes: GitOverview["changes"] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const path = row.slice(3);
    const rename = /[RC]/.test(row.slice(0, 2));
    const original = rename ? rows[++i] : undefined;
    if (!path.startsWith(prefix)) continue;
    if (path.slice(prefix.length).split("/").includes(".projector-trash")) continue;
    changes.push({
      path: path.slice(prefix.length),
      originalPath: original?.startsWith(prefix) ? original.slice(prefix.length) : undefined,
      index: row[0],
      worktree: row[1],
    });
  }
  if (options.summary) return { available: true, branch, changes };
  const [worktreeStats, indexStats] = await Promise.all([
    lineCounts(root, false),
    lineCounts(root, true),
  ]);
  await Promise.all(
    changes.map(async (change) => {
      change.executable = await location(root, change.path)
        .then((full) =>
          lstat(full).then(
            (info) => info.isFile() && os.tools.isExecutableFile(change.path, info.mode),
          ),
        )
        .catch(() => false);
    }),
  );
  applyLineCounts(changes, indexStats, "index");
  applyLineCounts(changes, worktreeStats, "worktree");
  return { available: true, branch, changes };
}

async function lineCounts(root: string, cached: boolean) {
  try {
    return parseNumstat(
      await git(root, [
        "diff",
        ...(cached ? ["--cached"] : []),
        "--numstat",
        "-z",
        "-M",
        "--relative",
        "--",
      ]),
    );
  } catch {
    return new Map<string, Numstat>();
  }
}

function applyLineCounts(
  changes: GitOverview["changes"],
  stats: Map<string, Numstat>,
  side: "index" | "worktree",
) {
  for (const change of changes) {
    const stat = stats.get(change.path);
    if (!stat || stat.binary || stat.additions == null || stat.deletions == null) continue;
    if (side === "index") {
      change.indexAdditions = stat.additions;
      change.indexDeletions = stat.deletions;
    } else {
      change.worktreeAdditions = stat.additions;
      change.worktreeDeletions = stat.deletions;
    }
  }
}
// Serialize index writes even when multiple SDK clients act at once.
const pendingGitWrites = new Map<string, Promise<unknown>>();
/** Runs a write after the pending ones of the same repository finished. */
export async function serializeGitWrite<T>(root: string, write: () => Promise<T>): Promise<T> {
  const repository = (await git(root, ["rev-parse", "--absolute-git-dir"])).trim();
  const previous = pendingGitWrites.get(repository);
  const operation = (async () => {
    await previous?.catch(() => {});
    return write();
  })();
  pendingGitWrites.set(repository, operation);
  try {
    return await operation;
  } finally {
    if (pendingGitWrites.get(repository) === operation) pendingGitWrites.delete(repository);
  }
}
export async function initializeProjectGit(root: string): Promise<GitOverview> {
  await git(root, ["init"]);
  return projectGit(root);
}

export async function mutateProjectGit(
  root: string,
  action: string,
  selection: string | string[],
): Promise<GitOverview> {
  if (!["stage", "unstage", "discard"].includes(action))
    throw new HttpError(400, "Неизвестное действие Git");
  const paths = [...new Set(Array.isArray(selection) ? selection : [selection])];
  if (!paths.length || paths.length > 10000) throw new HttpError(400, "Укажите файлы Git");
  for (const path of paths) {
    validatePath(path);
    if (!path || path.includes("\\") || (await pathExcluded(path)))
      throw new HttpError(403, "Выберите файл проекта");
  }
  const base = await realpath(root);
  return serializeGitWrite(base, async () => {
    const overview = await projectGit(base);
    const selected = paths.map((path) => {
      const change = overview.changes.find((entry) => entry.path === path);
      if (!change) throw new HttpError(404, "Изменение больше не найдено. Обновите Git.");
      return change;
    });
    const indexPaths = new Set(paths);
    const patterns = await excludePatterns();
    // Validate the entire selection before changing the shared index.
    for (const change of selected) {
      let ancestor = change.path;
      while (ancestor) {
        try {
          await mutationLocation(base, ancestor);
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          ancestor = ancestor.split("/").slice(0, -1).join("/");
        }
      }
      const conflict =
        change.index === "U" ||
        change.worktree === "U" ||
        ["AA", "DD"].includes(change.index + change.worktree);
      if (action !== "stage" && conflict)
        throw new HttpError(409, "Сначала разрешите конфликт слияния");
      if (action === "unstage") {
        if ([" ", "?"].includes(change.index)) throw new HttpError(409, "Нет изменений Staged");
        if (change.index === "R") {
          if (!change.originalPath)
            throw new HttpError(
              409,
              "Переименование пересекает границу проекта. Откройте корень репозитория.",
            );
          validatePath(change.originalPath);
          if (isExcludedPath(change.originalPath, patterns))
            throw new HttpError(403, "Недоступный путь Git");
          indexPaths.add(change.originalPath);
        }
      } else if (change.worktree === " ") throw new HttpError(409, "Нет рабочих изменений");
    }
    if (action === "stage") await git(base, ["add", "--", ...paths]);
    else if (action === "unstage") {
      const hasHead = await git(base, ["rev-parse", "--verify", "HEAD"]).then(
        () => true,
        () => false,
      );
      await git(
        base,
        hasHead
          ? ["restore", "--staged", "--", ...indexPaths]
          : ["rm", "--cached", "-f", "--", ...indexPaths],
      );
    } else {
      const tracked = selected
        .filter((change) => change.index !== "?")
        .map((change) => change.path);
      if (tracked.length) await git(base, ["restore", "--worktree", "--", ...tracked]);
      for (const change of selected)
        if (change.index === "?") await mutateProjectEntry(base, "delete", change.path);
    }
    return projectGit(base);
  });
}
export async function gitText(root: string, ref: string, path: string) {
  validatePath(path);
  const prefix = (await git(root, ["rev-parse", "--show-prefix"])).trim();
  const value = await git(root, ["show", `${ref}:${prefix}${path}`], MAX_TEXT_BYTES);
  return decode(Buffer.from(value));
}
export async function projectComparison(
  root: string,
  path: string,
  staged: boolean,
): Promise<FileComparison> {
  validatePath(path);
  const overview = await projectGit(root);
  const change = overview.changes.find((item) => item.path === path);
  if (!change) throw new HttpError(404, "Изменение больше не найдено. Обновите Git.");
  if (
    change.index === "U" ||
    change.worktree === "U" ||
    ["AA", "DD"].includes(change.index + change.worktree)
  )
    throw new HttpError(
      409,
      "Конфликт слияния. Откройте файл в дереве, чтобы просмотреть маркеры конфликта.",
    );
  const status = staged ? change.index : change.worktree;
  if (status === " ") throw new HttpError(404, "Изменение больше не найдено");
  const untracked = change.index === "?";
  const originalPath = staged ? (change.originalPath ?? path) : path;
  const original =
    untracked || status === "A" ? "" : await gitText(root, staged ? "HEAD" : "", originalPath);
  const modified =
    status === "D"
      ? ""
      : staged
        ? await gitText(root, "", path)
        : (await readProjectFile(root, path)).content;
  return { path, original, modified, staged };
}
/**
 * Index version of a tracked file for editor gutter decorations. Like VS Code,
 * staged changes are not marked and untracked files have no gutter.
 */
export async function projectGutter(root: string, path: string): Promise<GitGutter> {
  validatePath(path);
  const unavailable: GitGutter = { available: false, original: "" };
  try {
    await git(root, ["rev-parse", "--show-toplevel"]);
    await git(root, ["ls-files", "--error-unmatch", "--", path]);
    return { available: true, original: await git(root, ["show", `:./${path}`]) };
  } catch {
    return unavailable;
  }
}
