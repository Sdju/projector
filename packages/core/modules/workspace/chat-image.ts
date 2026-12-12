import { trimDriveSlash } from "./paths.ts";
/** The local path of an absolute file URL, without the query and with the drive slash dropped. */
export function fileUrlPath(src: string): string | undefined {
  try {
    const url = new URL(src);
    let path = decodeURIComponent(url.pathname);
    // `file://localhost/...` is the same local file as `file:///...`.
    if (url.host && url.host !== "localhost") path = `//${url.host}${path}`;
    const local = trimDriveSlash(path);
    return local || undefined;
  } catch {
    return;
  }
}

/**
 * The project-relative path `href` points to, resolved against the document `path`. Foreign
 * schemes, anchors, parent segments, NUL and backslashes are not project paths.
 */
export function markdownPath(href: string, path: string): string | undefined {
  if (!href || href.startsWith("#") || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return;
  try {
    const url = new URL(href, `https://projector.invalid/${path}`);
    const result = decodeURIComponent(url.pathname.slice(1));
    if (result.split("/").includes("..") || result.includes("\0") || result.includes("\\")) return;
    return result;
  } catch {
    return;
  }
}

/** Static routes of the app itself: they are served as they are, not as project files. */
const APP_ASSET = /^\/(?:api|assets|file-icons)(?:\/|$)/i;

/** A filesystem path written as an absolute path, without a query or fragment. */
function localPath(src: string): string | undefined {
  const raw = src.split(/[?#]/)[0] ?? "";
  if (!raw) return;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function resolveChatImage(
  src: string,
): string | { path: string; external: boolean } | undefined {
  const value = trimDriveSlash(src.trim());
  if (!value) return;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^data:image\//i.test(value)) return value;
  if (/^blob:/i.test(value)) return value;
  if (value.startsWith("//")) return `https:${value}`;
  if (/^file:\/\//i.test(value)) {
    const path = fileUrlPath(value);
    return path ? { path, external: true } : undefined;
  }
  if (/^[a-z]:[\\/]/i.test(value)) {
    const path = localPath(value);
    return path ? { path, external: true } : undefined;
  }
  if (value.startsWith("/")) {
    if (APP_ASSET.test(value)) return value;
    const path = localPath(value);
    return path ? { path, external: true } : undefined;
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return;
  if (value.includes("\\") || value.split("/").includes("..")) return;
  const path = markdownPath(value, "");
  if (!path) return;
  return { path, external: false };
}
