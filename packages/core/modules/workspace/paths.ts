import type { BinaryDiffMeta } from "./contract.ts";

/**
 * A Windows path that passed through a URL keeps a slash before its drive: `/C:/work/app` is
 * `C:/work/app`. Other paths, including POSIX ones, are unchanged.
 */
export function trimDriveSlash(path: string): string {
  return path.replace(/^\/([a-z]):(?=[\\/])/i, "$1:");
}

/** Project-relative paths use forward slashes, including on the wire. */
export function parentPath(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

export function moveDestination(path: string, directory: string): string | undefined {
  if (!path || directory === path || directory.startsWith(`${path}/`)) return;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const destination = directory ? `${directory}/${name}` : name;
  return destination === path ? undefined : destination;
}

export function relocatedPath(path: string, source: string, destination: string): string {
  return path === source || path.startsWith(`${source}/`)
    ? destination + path.slice(source.length)
    : path;
}

/** Raster image extensions shown by URL rather than read as UTF-8 text (SVG is text). */
export function isRasterImagePath(path: string): boolean {
  return /\.(?:png|jpe?g|gif|webp|avif)$/i.test(path);
}

/** Shared binary/image diff payload for local Git, GitHub and GitLab providers. */
export function binaryDiff(
  path: string,
  opts: {
    originalPath?: string;
    includeOriginalPath?: boolean;
    modified?: boolean;
    original?: boolean;
    allowModifiedImage?: boolean;
    maxImageBytes?: number;
    size?: number;
    originalSize?: number;
    status?: string;
  } = {},
): { path: string; original: ""; modified: ""; binary: true } & Omit<BinaryDiffMeta, "binary"> {
  const orig = opts.originalPath ?? path;
  const modRaster = opts.modified !== false && isRasterImagePath(path);
  const origRaster = opts.original !== false && isRasterImagePath(orig);
  const fits = (n?: number) =>
    opts.maxImageBytes === undefined || n === undefined || n <= opts.maxImageBytes;
  return {
    path,
    original: "",
    modified: "",
    binary: true,
    ...(modRaster || origRaster
      ? {
          image: modRaster && opts.allowModifiedImage !== false && fits(opts.size),
          originalImage: origRaster && fits(opts.originalSize),
        }
      : {}),
    ...(opts.includeOriginalPath && opts.originalPath && opts.originalPath !== path
      ? { originalPath: opts.originalPath }
      : {}),
    ...(opts.originalSize !== undefined ? { originalSize: opts.originalSize } : {}),
    ...(opts.size !== undefined ? { size: opts.size } : {}),
    ...(opts.status !== undefined ? { status: opts.status } : {}),
  };
}
