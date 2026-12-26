import { lstat, open } from "node:fs/promises";
import { HttpError } from "../http/index.ts";
import {
  binaryDiff,
  isRasterImagePath,
  type FileComparison,
} from "@ai-projector/core/modules/workspace/index.ts";
import { MAX_BYTES, location, validatePath } from "./paths.ts";
import { readProjectFile } from "./files.ts";
import { git, gitText, projectGit } from "./git.ts";

export const MAX_GIT_IMAGE_BYTES = 8 * MAX_BYTES;

export const gitProjectPrefix = async (root: string) =>
  (await git(root, ["rev-parse", "--show-prefix"]).catch(() => "")).trim();

/** Type and byte size of a Git object at `spec`, or `undefined` if missing. */
export async function inspectGitObject(root: string, spec: string) {
  const type = (await git(root, ["cat-file", "-t", spec]).catch(() => "")).trim();
  if (!type) return undefined;
  if (type !== "blob") return { type };
  const size = Number((await git(root, ["cat-file", "-s", spec]).catch(() => "")).trim());
  return { type, size: Number.isSafeInteger(size) && size >= 0 ? size : undefined };
}

export async function gitBlobSize(root: string, ref: string, path: string, prefix?: string) {
  const p = prefix ?? (await gitProjectPrefix(root));
  const meta = await inspectGitObject(root, `${ref}:${p}${path}`);
  return meta?.type === "blob" ? meta.size : undefined;
}

async function worktreeFileSize(root: string, path: string) {
  try {
    const info = await lstat(await location(root, path));
    return info.isFile() ? info.size : undefined;
  } catch {
    return undefined;
  }
}

async function isWorktreeFileBinary(root: string, path: string) {
  try {
    const file = await open(await location(root, path), "r");
    try {
      const buf = Buffer.allocUnsafe(8192);
      const { bytesRead } = await file.read(buf, 0, 8192, 0);
      return buf.subarray(0, bytesRead).includes(0);
    } finally {
      await file.close();
    }
  } catch {
    return false;
  }
}

export async function isGitDiffBinary(root: string, args: string[]) {
  try {
    const out = await git(root, ["diff", "--numstat", "-z", ...args]);
    return out.split("\0").some((entry) => entry.startsWith("-\t-\t"));
  } catch {
    return false;
  }
}

const isOversizeError = (e: unknown) =>
  (e instanceof HttpError && e.status === 413) ||
  (e instanceof Error && /maxBuffer/i.test(e.message));

export async function projectComparison(
  root: string,
  path: string,
  staged: boolean,
): Promise<FileComparison> {
  validatePath(path);
  const change = (await projectGit(root)).changes.find((item) => item.path === path);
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
  const hasOriginal = !untracked && status !== "A";
  const hasModified = status !== "D";
  const binaryResult = async (): Promise<FileComparison> => {
    const prefix = await gitProjectPrefix(root);
    const [originalSize, size] = await Promise.all([
      hasOriginal ? gitBlobSize(root, staged ? "HEAD" : "", originalPath, prefix) : undefined,
      hasModified
        ? staged
          ? gitBlobSize(root, "", path, prefix)
          : worktreeFileSize(root, path)
        : undefined,
    ]);
    return {
      ...binaryDiff(path, {
        originalPath: staged ? change.originalPath : undefined,
        includeOriginalPath: staged,
        modified: hasModified,
        original: hasOriginal,
        maxImageBytes: MAX_GIT_IMAGE_BYTES,
        originalSize,
        size,
        status,
      }),
      staged,
    };
  };
  if ((hasModified && isRasterImagePath(path)) || (hasOriginal && isRasterImagePath(originalPath)))
    return binaryResult();
  try {
    const original = hasOriginal ? await gitText(root, staged ? "HEAD" : "", originalPath) : "";
    const modified = hasModified
      ? staged
        ? await gitText(root, "", path)
        : (await readProjectFile(root, path)).content
      : "";
    return { path, original, modified, staged };
  } catch (error) {
    if (error instanceof HttpError && error.status === 415) return binaryResult();
    if (isOversizeError(error)) {
      const binary = untracked
        ? await isWorktreeFileBinary(root, path)
        : (hasModified && !staged && (await isWorktreeFileBinary(root, path))) ||
          (await isGitDiffBinary(root, [
            ...(staged ? ["--cached"] : []),
            "-M",
            "--",
            ...(originalPath !== path ? [originalPath] : []),
            path,
          ]));
      if (binary) return binaryResult();
    }
    throw error;
  }
}
