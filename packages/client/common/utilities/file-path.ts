import { trimDriveSlash } from "@ai-projector/core/modules/workspace/index.ts";

export { fileUrlPath } from "@ai-projector/core/modules/workspace/index.ts";
/** Whether a path already points outside a project: absolute POSIX, Windows drive or UNC. */
export function isLocalPath(path: string): boolean {
  return path.startsWith("/") || /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\");
}

/** The absolute path of a project file; an already local path stays as it is. */
export function absoluteLocalPath(root: string, path: string): string {
  const local = trimDriveSlash(path);
  if (isLocalPath(local)) return local;
  const base = root.replace(/[\\/]+$/, "");
  return base ? `${base}/${local.replace(/^\.\//, "")}` : local;
}
