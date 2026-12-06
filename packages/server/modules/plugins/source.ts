import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const maxArchiveBytes = 20 * 1024 * 1024;
const maxPackageBytes = 50 * 1024 * 1024;
const maxPackageFiles = 5_000;
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const npmShellOption = process.platform === "win32" ? { shell: true } : {};

export type PluginInstallOrigin =
  | { kind: "npm"; spec: string; integrity?: string }
  | { kind: "git"; url: string; ref?: string; path?: string; commit: string };

export interface DownloadedPlugin {
  path: string;
  origin: PluginInstallOrigin;
  cleanup: () => Promise<void>;
}

const npmPattern = /^(@[a-z0-9~][a-z0-9-._~]*\/)?[a-z0-9~][a-z0-9-._~]*(@[a-z0-9-._^~>=<]+)?$/i;

export interface PluginGitSource {
  url: string;
  ref?: string;
  path?: string;
}

function hasControlOrSpace(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function splitGitFragment(fragment?: string): { ref?: string; path?: string } {
  if (!fragment) return {};
  const separator = fragment.indexOf(":");
  const ref = (separator < 0 ? fragment : fragment.slice(0, separator)) || undefined;
  const path = separator < 0 ? undefined : fragment.slice(separator + 1).replace(/^\/+|\/+$/g, "");
  if (
    ref &&
    (ref.startsWith("-") || ref.includes("..") || ref.includes("\\") || hasControlOrSpace(ref))
  )
    throw new Error("Некорректный Git ref");
  if (separator >= 0 && !path) throw new Error("Укажите поддиректорию плагина после :");
  if (
    path &&
    (path.startsWith("/") ||
      path.includes("\\") ||
      path.split("/").some((part) => !part || part === "." || part === ".."))
  )
    throw new Error("Небезопасная поддиректория Git-плагина");
  return { ref, path };
}

export function parsePluginGitSource(spec: string): PluginGitSource | undefined {
  const shorthand = /^github:([a-z0-9_.-]+\/[a-z0-9_.-]+)(?:#(.+))?$/i.exec(spec);
  const value = shorthand ? `https://github.com/${shorthand[1]}` : spec;
  const fragment =
    shorthand?.[2] ?? (value.includes("#") ? value.slice(value.indexOf("#") + 1) : undefined);
  const { ref, path } = splitGitFragment(fragment);
  const withoutRef = value.split("#", 1)[0];
  if (/^git@[^:]+:.+\/.+/.test(withoutRef)) return { url: withoutRef, ref, path };
  let url: URL;
  try {
    url = new URL(withoutRef);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "ssh:") return undefined;
  if ((url.protocol === "https:" && url.username) || url.password)
    throw new Error("Не указывайте учётные данные в URL Git");
  return { url: url.toString(), ref, path };
}

async function checkPackageTree(root: string): Promise<void> {
  let bytes = 0;
  let files = 0;
  async function visit(path: string): Promise<void> {
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error("Символические ссылки в плагинах не поддерживаются");
    if (info.isDirectory()) {
      for (const entry of await readdir(path)) await visit(join(path, entry));
      return;
    }
    if (!info.isFile()) throw new Error("Плагин может содержать только обычные файлы и папки");
    bytes += info.size;
    files += 1;
    if (bytes > maxPackageBytes) throw new Error("Распакованный плагин превышает 50 МБ");
    if (files > maxPackageFiles) throw new Error("Плагин содержит слишком много файлов");
  }
  await visit(root);
}

function parseTarEntrySize(line: string): number {
  const gnu = /^\S+\s+\S+\s+(\d+)\s+/.exec(line);
  if (gnu) return Number(gnu[1]);
  const bsd = /^\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+/.exec(line);
  return bsd ? Number(bsd[1]) : 0;
}

function checkTarListing(listing: string): void {
  let bytes = 0;
  let files = 0;
  for (const line of listing.split("\n").filter(Boolean)) {
    const kind = line[0];
    if (kind !== "-" && kind !== "d")
      throw new Error("Архив плагина содержит неподдерживаемые записи");
    if (kind === "-") {
      files += 1;
      bytes += parseTarEntrySize(line);
      if (bytes > maxPackageBytes) throw new Error("Распакованный плагин превышает 50 МБ");
      if (files > maxPackageFiles) throw new Error("Плагин содержит слишком много файлов");
    }
  }
}

async function downloadNpm(spec: string, root: string): Promise<PluginInstallOrigin> {
  if (!npmPattern.test(spec)) throw new Error("Некорректное имя или версия npm-пакета");
  const archiveDir = join(root, "archive");
  const content = join(root, "content");
  await mkdir(archiveDir);
  await mkdir(content);
  // cmd would consume the caret in semver ranges and interpret comparison operators.
  const npmSpec = process.platform === "win32" ? `"${spec}"` : spec;
  await execute(
    npmCommand,
    ["pack", "--ignore-scripts", "--json", "--pack-destination", ".", "--", npmSpec],
    {
      cwd: archiveDir,
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      ...npmShellOption,
    },
  );
  const archives = (await readdir(archiveDir)).filter((name) => name.endsWith(".tgz"));
  if (archives.length !== 1) throw new Error("npm не вернул архив плагина");
  const archive = join(archiveDir, archives[0]);
  if ((await stat(archive)).size > maxArchiveBytes)
    throw new Error("Архив плагина превышает 20 МБ");
  const { stdout: listing } = await execute("tar", ["-tvzf", archive], {
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  checkTarListing(listing);
  const { stdout: names } = await execute("tar", ["-tzf", archive], {
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  for (const entry of names.split("\n").filter(Boolean)) {
    const normalized = entry.replace(/^\.\//, "");
    if (
      normalized.startsWith("/") ||
      normalized.includes("\\") ||
      normalized.split("/").includes("..") ||
      (!normalized.startsWith("package/") && normalized !== "package")
    )
      throw new Error("Архив плагина содержит небезопасный путь");
  }
  await execute(
    "tar",
    ["-xzf", archive, "--no-same-owner", "--no-same-permissions", "-C", content],
    { timeout: 60_000, maxBuffer: 1024 * 1024, windowsHide: true },
  );
  await checkPackageTree(content);
  const integrity = `sha512-${createHash("sha512")
    .update(await readFile(archive))
    .digest("base64")}`;
  return { kind: "npm", spec, integrity };
}

async function runGit(args: string[], cwd?: string): Promise<string> {
  const { stdout } = await execute(
    "git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "http.followRedirects=false",
      "-c",
      "protocol.file.allow=never",
      "-c",
      "protocol.ext.allow=never",
      ...args,
    ],
    {
      cwd,
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_ALLOW_PROTOCOL: "https:ssh",
        GIT_TERMINAL_PROMPT: "0",
        GIT_LFS_SKIP_SMUDGE: "1",
      },
    },
  );
  return stdout.trim();
}

async function resolveGitTarget(content: string, path?: string): Promise<string> {
  if (!path) return content;
  const rootReal = await realpath(content);
  const target = join(content, ...path.split("/"));
  let targetReal: string;
  try {
    targetReal = await realpath(target);
  } catch {
    throw new Error(`Поддиректория ${path} не найдена в Git-репозитории`);
  }
  if (!targetReal.startsWith(`${rootReal}${sep}`))
    throw new Error("Небезопасная поддиректория Git-плагина");
  if (!(await lstat(target)).isDirectory())
    throw new Error(`Путь ${path} в Git-репозитории не является папкой`);
  return target;
}

async function downloadGit(parsed: PluginGitSource, root: string): Promise<PluginInstallOrigin> {
  const content = join(root, "content");
  if (parsed.ref && /^[a-f0-9]{40}$/i.test(parsed.ref)) {
    await mkdir(content);
    await runGit(["init", "--quiet", "--template=", content]);
    await runGit(["remote", "add", "origin", "--", parsed.url], content);
    await runGit(["fetch", "--depth", "1", "--no-tags", "origin", parsed.ref], content);
    await runGit(["checkout", "--detach", "FETCH_HEAD"], content);
  } else {
    await runGit([
      "clone",
      "--depth",
      "1",
      "--no-tags",
      "--single-branch",
      ...(parsed.ref ? ["--branch", parsed.ref] : []),
      "--",
      parsed.url,
      content,
    ]);
  }
  const commit = await runGit(["rev-parse", "HEAD"], content);
  if (!/^[a-f0-9]{40}$/i.test(commit)) throw new Error("Git вернул некорректный commit");
  await rm(join(content, ".git"), { recursive: true, force: true });
  const target = await resolveGitTarget(content, parsed.path);
  await checkPackageTree(target);
  return { kind: "git", url: parsed.url, ref: parsed.ref, path: parsed.path, commit };
}

/** Downloads without running package lifecycle/build scripts; the caller validates the Projector manifest. */
export async function downloadPluginSource(specifier: unknown): Promise<DownloadedPlugin> {
  const spec = typeof specifier === "string" ? specifier.trim() : "";
  if (!spec) throw new Error("Укажите npm-пакет или Git-репозиторий");
  const root = await mkdtemp(join(tmpdir(), "projector-plugin-source-"));
  try {
    const gitSource = parsePluginGitSource(spec);
    const origin = gitSource ? await downloadGit(gitSource, root) : await downloadNpm(spec, root);
    return {
      path:
        origin.kind === "npm"
          ? join(root, "content", "package")
          : join(root, "content", ...(origin.path?.split("/") ?? [])),
      origin,
      cleanup: () => rm(root, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Не удалось загрузить плагин: ${message}`);
  }
}
