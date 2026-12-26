import {
  LARGE_FILE_BYTES,
  fileScopeQuery,
  isLiveScope,
  isRasterImagePath,
  largeFileQuestion,
  type CommitComparison,
  type FileComparison,
  type FileContent,
  type FileScope,
  type FileSides,
  type PullRequestComparison,
} from "@ai-projector/core/modules/workspace/index.ts";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import {
  workspaceAssetUrl,
  workspaceRequest,
  workspaceScopeAssetUrl,
  workspaceScopeRequest,
} from "../../workspace-api/index.ts";

/**
 * Reads a file for a new tab. A large one is announced first instead of read: the user is asked,
 * and `undefined` means they declined (or the tab was no longer wanted while they decided).
 */
export async function readFileConfirmed(
  projectId: string,
  path: string,
  external: boolean,
  ask: boolean,
  wanted: () => boolean,
  scope?: FileScope,
): Promise<(FileContent & { image?: boolean }) | undefined> {
  const read = (announce: boolean) =>
    workspaceRequest(projectId, external ? "external" : "file", {
      path,
      ...(announce ? { ask: "1" } : {}),
      ...(scope ? fileScopeQuery(scope) : {}),
    });
  const file = await read(ask);
  if (file.large === undefined) return file;
  if (
    !wanted() ||
    !(await confirmDialog({
      title: "Открыть большой файл?",
      message: largeFileQuestion(path, file.large),
      confirmLabel: "Открыть",
    }))
  )
    return undefined;
  return read(false);
}

/** Picks the source of a new tab: a committed snapshot, a working file, or a Git diff. */
export async function readOpenData(
  projectId: string,
  path: string,
  options: {
    external: boolean;
    staged?: boolean;
    scope?: FileScope;
    originalPath?: string;
    ask: boolean;
    wanted: () => boolean;
  },
): Promise<(FileContent & { image?: boolean }) | FileComparison | FileSides | undefined> {
  if (options.scope?.kind === "compare")
    return workspaceScopeRequest(projectId, options.scope, "compare-file", {
      path,
      ...(options.originalPath ? { originalPath: options.originalPath } : {}),
    });
  if (options.scope && !isLiveScope(options.scope))
    return readFileConfirmed(projectId, path, false, options.ask, options.wanted, options.scope);
  if (options.staged === undefined)
    return readFileConfirmed(projectId, path, options.external, options.ask, options.wanted);
  return workspaceRequest(projectId, "diff", {
    path,
    staged: String(options.staged),
  });
}

/** Resolves a commit-scoped asset URL, returning `undefined` when the provider cannot serve it. */
export function safeCommitAssetUrl(projectId: string, rev: string | undefined, path: string) {
  if (!rev) return undefined;
  try {
    return workspaceScopeAssetUrl(projectId, { kind: "commit", rev }, path) || undefined;
  } catch {
    return undefined;
  }
}

/** Resolves before/after image URLs and binary diff fields for a newly loaded tab. */
export function resolveOpenFileDiffFields(
  projectId: string,
  path: string,
  data: (FileContent & { image?: boolean }) | FileComparison | FileSides,
  options: { external: boolean; staged?: boolean; scope?: FileScope; originalPath?: string },
) {
  const { external, staged, scope } = options;
  const originalPath = ("originalPath" in data && data.originalPath) || options.originalPath;
  const image =
    "image" in data && data.image
      ? staged
        ? safeCommitAssetUrl(projectId, ":index", path)
        : staged === false || !scope || isLiveScope(scope)
          ? workspaceAssetUrl(projectId, path, external)
          : scope.kind === "commit"
            ? workspaceScopeAssetUrl(projectId, scope, path)
            : scope.kind === "compare"
              ? safeCommitAssetUrl(projectId, scope.to, path)
              : undefined
      : undefined;
  const originalRev =
    staged !== undefined
      ? staged
        ? "HEAD"
        : ":index"
      : scope?.kind === "compare"
        ? scope.from
        : undefined;
  return {
    image,
    originalImage:
      "originalImage" in data && data.originalImage
        ? safeCommitAssetUrl(projectId, originalRev, originalPath || path)
        : undefined,
    originalPath,
    originalSize: "originalSize" in data ? data.originalSize : undefined,
    diffStatus: "status" in data ? data.status : undefined,
    content: "modified" in data ? data.modified : data.content,
    archive: "archive" in data ? data.archive : undefined,
    original: "original" in data ? data.original : undefined,
  };
}

/** Resolves tab fields for a commit or pull-request diff response. */
export function resolveCommitDiffTabFields(
  projectId: string,
  path: string,
  data: CommitComparison | PullRequestComparison,
  refs: { headRef?: string; baseRef?: string; fallbackRaster?: boolean } = {},
) {
  const originalPath = data.originalPath ?? path;
  const hasMod =
    data.image ??
    Boolean(refs.fallbackRaster && data.binary && isRasterImagePath(path) && data.status !== "D");
  const hasOrig =
    data.originalImage ??
    Boolean(
      refs.fallbackRaster && data.binary && isRasterImagePath(originalPath) && data.status !== "A",
    );
  return {
    path,
    content: data.modified,
    original: data.original,
    commit: data.hash,
    parent: data.parent,
    originalPath: data.originalPath,
    binary: data.binary,
    image: hasMod ? safeCommitAssetUrl(projectId, refs.headRef ?? data.hash, path) : undefined,
    originalImage: hasOrig
      ? safeCommitAssetUrl(projectId, refs.baseRef ?? data.parentHash, originalPath)
      : undefined,
    size: data.size,
    originalSize: data.originalSize,
    diffStatus: data.status,
  };
}

/** A file picked from the system is not read by the server: the same question, by its size. */
export async function confirmBrowserFile(source: File): Promise<boolean> {
  if (source.size < LARGE_FILE_BYTES || isRasterImagePath(source.name)) return true;
  return confirmDialog({
    title: "Открыть большой файл?",
    message: largeFileQuestion(source.name, source.size),
    confirmLabel: "Открыть",
  });
}
