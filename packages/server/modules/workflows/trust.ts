import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import {
  createTrustStore,
  projectRoot,
  projectTrustDescriptor,
  type ProjectTrustDescriptor,
  type ProjectTrustState,
} from "../trusted-project-file/index.ts";

const ALLOWED_EXTENSIONS = new Set([".ts", ".mjs", ".js"]);
const MAX_WORKFLOW_FILES = 100;
const MAX_WORKFLOW_FILE_BYTES = 512 * 1024;

const trustStore = createTrustStore<{ hash: string; trustedAt: string }>({
  file: () => join(dataDir(), "project-workflow-trust.json"),
  fields: ["hash", "trustedAt"],
});

export interface ScannedWorkflowFile {
  name: string;
  relativePath: string;
  fullPath: string;
  hash: string;
}

export interface ProjectWorkflowScan {
  root: string;
  dir: string;
  files: ScannedWorkflowFile[];
  aggregateHash?: string;
}

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
}

export async function scanWorkflowDirectory(
  root: string,
  dir: string,
): Promise<ScannedWorkflowFile[]> {
  let realBase: string;
  try {
    realBase = await realpath(root);
  } catch {
    return [];
  }
  let realDir: string;
  try {
    const stat = await lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return [];
    realDir = await realpath(dir);
  } catch {
    return [];
  }
  if (realDir !== realBase && !isInside(realBase, realDir)) return [];

  let names: string[];
  try {
    names = await readdir(realDir);
  } catch {
    return [];
  }

  const files: ScannedWorkflowFile[] = [];
  for (const name of names.sort()) {
    if (files.length >= MAX_WORKFLOW_FILES) break;
    if (name.startsWith(".") || name.startsWith("_")) continue;
    const ext = extname(name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) continue;

    const fullPath = join(realDir, name);
    let stat;
    try {
      stat = await lstat(fullPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_WORKFLOW_FILE_BYTES) continue;

    let realFile: string;
    try {
      realFile = await realpath(fullPath);
    } catch {
      continue;
    }
    if (!isInside(realBase, realFile)) continue;

    const content = await readFile(realFile, "utf8");
    const hash = createHash("sha256").update(content).digest("hex");
    files.push({
      name,
      relativePath: relative(realBase, realFile),
      fullPath: realFile,
      hash,
    });
  }
  return files;
}

function aggregateHashes(files: readonly ScannedWorkflowFile[]): string | undefined {
  if (!files.length) return undefined;
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file.relativePath}\0${file.hash}\n`);
  }
  return hash.digest("hex");
}

export async function scanProjectWorkflowFiles(projectId: string): Promise<ProjectWorkflowScan> {
  const root = await projectRoot(projectId);
  const dir = join(root, ".projector", "workflows");
  const files = await scanWorkflowDirectory(root, dir);
  return { root, dir, files, aggregateHash: aggregateHashes(files) };
}

export async function projectWorkflowTrustState(projectId: string): Promise<ProjectTrustState> {
  let scan: ProjectWorkflowScan;
  try {
    scan = await scanProjectWorkflowFiles(projectId);
  } catch {
    return { root: "", exists: false, trusted: false, revoked: false };
  }
  if (!scan.files.length || !scan.aggregateHash) {
    return { root: scan.root, exists: false, trusted: false, revoked: false };
  }
  const stored = await trustStore.read();
  const entry = stored[scan.root];
  const trusted = entry?.hash === scan.aggregateHash;
  const revoked = Boolean(entry?.hash && entry.hash !== scan.aggregateHash);
  return {
    root: scan.root,
    exists: true,
    trusted,
    hash: scan.aggregateHash,
    revoked,
  };
}

export async function setProjectWorkflowTrust(
  projectId: string,
  trusted: boolean,
): Promise<ProjectTrustState> {
  const scan = await scanProjectWorkflowFiles(projectId);
  if (!trusted || !scan.aggregateHash) {
    await trustStore.set(scan.root, null);
  } else {
    await trustStore.set(scan.root, {
      hash: scan.aggregateHash,
      trustedAt: new Date().toISOString(),
    });
  }
  return projectWorkflowTrustState(projectId);
}

export const projectWorkflowTrustDescriptor: ProjectTrustDescriptor = projectTrustDescriptor(
  "workflows",
  trustStore,
  projectWorkflowTrustState,
);
