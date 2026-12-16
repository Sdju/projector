import { createReadStream } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { os } from "@ai-projector/core/modules/os/index.ts";
import { isExcludedPath } from "@ai-projector/core/modules/workspace/index.ts";
import { HttpError, contentDisposition } from "../http/index.ts";
import { excludePatterns } from "./files-exclude.ts";
import { git } from "./git.ts";
import { resolveRevision, validateRelativePath } from "./git-tree.ts";
import { location, pathExcluded } from "./paths.ts";
import { ZipStreamWriter } from "./zip-stream.ts";

const MAX_ZIP_ENTRIES = 50_000;

function baseName(relPath: string): string {
  const parts = relPath.split("/").filter(Boolean);
  return parts.at(-1) || "download";
}

function collapseNested(paths: string[]): string[] {
  const unique = [...new Set(paths)].sort((a, b) => a.length - b.length || a.localeCompare(b));
  const top: string[] = [];
  for (const path of unique) {
    if (!top.some((parent) => path === parent || path.startsWith(`${parent}/`))) top.push(path);
  }
  return top;
}

function archiveNameFor(paths: string[]): string {
  if (paths.length === 1) return `${baseName(paths[0]!)}.zip`;
  return `${baseName(paths[0]!)}-${paths.length}.zip`;
}

function setDownloadHeaders(
  res: ServerResponse,
  filename: string,
  contentType: string,
  length?: number,
): void {
  res.statusCode = 200;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", contentDisposition(filename));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cache-Control", "private, no-store");
  if (length !== undefined && Number.isSafeInteger(length) && length >= 0) {
    res.setHeader("Content-Length", String(length));
  }
}

async function normalizePaths(rawPaths: string[]): Promise<string[]> {
  const cleaned = rawPaths.map((value) => value.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
  if (!cleaned.length) throw new HttpError(400, "Укажите путь для скачивания");
  const paths = collapseNested(cleaned);
  for (const path of paths) {
    validateRelativePath(path);
    if (await pathExcluded(path)) throw new HttpError(403, "Выберите файл дерева проекта");
  }
  return paths;
}

function streamLiveFile(res: ServerResponse, fullPath: string, filename: string, size: number) {
  return new Promise<void>((resolve, reject) => {
    setDownloadHeaders(res, filename, "application/octet-stream", size);
    const stream = createReadStream(fullPath);
    const finish = () => resolve();
    stream.on("error", (error) => {
      if (!res.headersSent) reject(error);
      else {
        res.destroy();
        resolve();
      }
    });
    res.on("close", () => {
      stream.destroy();
      finish();
    });
    res.on("finish", finish);
    stream.pipe(res);
  });
}

async function addDirectoryToZip(
  writer: ZipStreamWriter,
  diskPath: string,
  relPath: string,
  zipPrefix: string,
  patterns: readonly string[],
  counter: { count: number },
  res: ServerResponse,
): Promise<void> {
  if (res.destroyed) return;
  const entries = await readdir(diskPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  if (!entries.length) {
    if (++counter.count > MAX_ZIP_ENTRIES) throw new Error("Слишком много файлов для архива");
    const info = await lstat(diskPath);
    await writer.addDirectory(zipPrefix, info.mtime);
    return;
  }
  for (const entry of entries) {
    if (res.destroyed) return;
    if (entry.isSymbolicLink()) continue;
    const childRel = relPath ? `${relPath}/${entry.name}` : entry.name;
    if (isExcludedPath(childRel, patterns)) continue;
    const childDisk = join(diskPath, entry.name);
    const childZip = `${zipPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await addDirectoryToZip(writer, childDisk, childRel, childZip, patterns, counter, res);
    } else if (entry.isFile()) {
      if (++counter.count > MAX_ZIP_ENTRIES) throw new Error("Слишком много файлов для архива");
      const info = await lstat(childDisk);
      await writer.addFile(childZip, createReadStream(childDisk), {
        mtime: info.mtime,
        executable: (info.mode & 0o111) !== 0,
      });
    }
  }
}

async function streamLiveZip(
  res: ServerResponse,
  targets: { rel: string; full: string; directory: boolean; mtime: Date; mode: number }[],
  archiveName: string,
): Promise<void> {
  const patterns = await excludePatterns();
  const baseNames = new Set(targets.map((target) => baseName(target.rel)));
  const useFullRel = baseNames.size !== targets.length;

  setDownloadHeaders(res, archiveName, "application/zip");
  const writer = new ZipStreamWriter(res);
  const counter = { count: 0 };
  try {
    for (const target of targets) {
      if (res.destroyed) return;
      const zipPath = useFullRel ? target.rel : baseName(target.rel);
      if (target.directory) {
        await addDirectoryToZip(writer, target.full, target.rel, zipPath, patterns, counter, res);
      } else {
        if (++counter.count > MAX_ZIP_ENTRIES) throw new Error("Слишком много файлов для архива");
        await writer.addFile(zipPath, createReadStream(target.full), {
          mtime: target.mtime,
          executable: (target.mode & 0o111) !== 0,
        });
      }
    }
    if (!res.destroyed) await writer.finish();
  } catch {
    if (!res.destroyed) res.destroy();
  }
}

function streamGitCommand(
  res: ServerResponse,
  root: string,
  args: string[],
  filename: string,
  contentType: string,
  length?: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = os.tools.spawnProcess({
      command: "git",
      args: ["--literal-pathspecs", "-C", root, ...args],
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
      },
    });
    if (!child.stdout || !child.stderr) {
      child.kill();
      reject(new Error("Не удалось запустить git"));
      return;
    }
    setDownloadHeaders(res, filename, contentType, length);
    res.on("close", () => {
      if (!child.killed) child.kill();
      resolve();
    });
    child.on("error", (error) => {
      if (!res.headersSent) reject(error);
      else {
        res.destroy();
        resolve();
      }
    });
    child.stderr.resume();
    child.stdout.on("error", () => {
      res.destroy();
      resolve();
    });
    child.on("close", (code) => {
      if (code && !res.writableEnded) res.destroy();
      resolve();
    });
    child.stdout.pipe(res);
  });
}

async function sendCommitDownload(
  res: ServerResponse,
  root: string,
  paths: string[],
  rev: string,
): Promise<void> {
  const commit = await resolveRevision(root, rev);
  const prefix = (await git(root, ["rev-parse", "--show-prefix"])).trim();

  if (paths.length === 1) {
    const rel = paths[0]!;
    const spec = `${commit}:${prefix}${rel}`;
    const kind = (await git(root, ["cat-file", "-t", spec]).catch(() => "")).trim();
    if (!kind) throw new HttpError(404, "Файл не найден в этом коммите");
    if (kind === "blob") {
      const size = Number((await git(root, ["cat-file", "-s", spec])).trim());
      await streamGitCommand(
        res,
        root,
        ["cat-file", "blob", spec],
        baseName(rel),
        "application/octet-stream",
        Number.isSafeInteger(size) && size >= 0 ? size : undefined,
      );
      return;
    }
    if (kind !== "tree") throw new HttpError(400, "Эту запись нельзя скачать");
    await streamGitCommand(
      res,
      root,
      ["-c", "core.autocrlf=false", "archive", "--format=zip", commit, "--", rel],
      archiveNameFor(paths),
      "application/zip",
    );
    return;
  }

  for (const rel of paths) {
    const spec = `${commit}:${prefix}${rel}`;
    const kind = (await git(root, ["cat-file", "-t", spec]).catch(() => "")).trim();
    if (kind !== "blob" && kind !== "tree")
      throw new HttpError(404, "Файл не найден в этом коммите");
  }
  await streamGitCommand(
    res,
    root,
    ["-c", "core.autocrlf=false", "archive", "--format=zip", commit, "--", ...paths],
    archiveNameFor(paths),
    "application/zip",
  );
}

/**
 * Streams one project file directly or packs folders / multiple entries into a streaming ZIP.
 * Supports both the live working tree and committed Git snapshots (`rev`).
 */
export async function sendProjectDownload(
  res: ServerResponse,
  root: string,
  rawPaths: string[],
  rev = "",
): Promise<void> {
  const paths = await normalizePaths(rawPaths);
  if (rev) {
    await sendCommitDownload(res, root, paths, rev);
    return;
  }

  const base = await realpath(root);
  const targets: {
    rel: string;
    full: string;
    directory: boolean;
    size: number;
    mtime: Date;
    mode: number;
  }[] = [];
  for (const rel of paths) {
    let full: string;
    try {
      full = await location(base, rel);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(404, "Файл или папка не найдены");
    }
    const info = await stat(full).catch(() => null);
    if (!info) throw new HttpError(404, "Файл или папка не найдены");
    if (!info.isFile() && !info.isDirectory())
      throw new HttpError(400, "Эту запись нельзя скачать");
    targets.push({
      rel,
      full,
      directory: info.isDirectory(),
      size: info.size,
      mtime: info.mtime,
      mode: info.mode,
    });
  }

  if (targets.length === 1 && !targets[0]!.directory) {
    const target = targets[0]!;
    await streamLiveFile(res, target.full, baseName(target.rel), target.size);
    return;
  }
  await streamLiveZip(res, targets, archiveNameFor(paths));
}
