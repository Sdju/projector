import { execFile } from "node:child_process";
import { access, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type {
  WorkflowFsApi,
  WorkflowGitApi,
  WorkflowGitCommitEntry,
  WorkflowGitStatusEntry,
} from "@ai-projector/core/modules/workflows/index.ts";

export const execFileAsync = promisify(execFile);
export const MAX_BUFFER = 8 * 1024 * 1024;
const MAX_STEP_PREVIEW_CHARS = 8_000;

export function truncatePreview(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > MAX_STEP_PREVIEW_CHARS
      ? `${value.slice(0, MAX_STEP_PREVIEW_CHARS)}…`
      : value;
  }
  if (value && typeof value === "object") {
    try {
      const json = JSON.stringify(value);
      if (json.length <= MAX_STEP_PREVIEW_CHARS) return value;
      return `${json.slice(0, MAX_STEP_PREVIEW_CHARS)}…`;
    } catch {
      return "[unserializable]";
    }
  }
  return value;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  signal: AbortSignal,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`Шаг превысил таймаут ${timeoutMs} мс.`));
    }, timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      rejectPromise(new Error("Запуск workflow остановлен."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolvePromise(value);
      },
      (error) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        rejectPromise(error);
      },
    );
  });
}

const SENSITIVE_NAMES = new Set([".env", ".env.local", ".env.production", ".env.development"]);

function isSensitiveRelativePath(rel: string): boolean {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  for (const part of parts) {
    if (part === ".git" || part === ".ssh" || part === ".gnupg") return true;
  }
  const name = basename(rel);
  return SENSITIVE_NAMES.has(name) || name.startsWith(".env.");
}

async function resolveSafePath(root: string, relativePath: string): Promise<string> {
  const realRoot = await realpath(root);
  const candidate = resolve(realRoot, relativePath);
  const rel = relative(realRoot, candidate);
  if (rel.startsWith("..") || rel.startsWith(sep)) {
    throw new Error(`Путь "${relativePath}" выходит за пределы проекта.`);
  }
  if (rel && isSensitiveRelativePath(rel)) {
    throw new Error(`Путь "${relativePath}" защищён политикой безопасности workflow.`);
  }
  return candidate;
}

export function createGitApi(cwd: string | undefined, signal: AbortSignal): WorkflowGitApi {
  const runGit = async (args: string[], options?: { timeoutMs?: number }): Promise<string> => {
    if (!cwd) throw new Error("Git API требует открытый проект (projectId / cwd).");
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      maxBuffer: MAX_BUFFER,
      timeout: options?.timeoutMs ?? 30_000,
      signal,
    });
    return stdout;
  };

  return {
    async available() {
      if (!cwd) return false;
      try {
        const out = await runGit(["rev-parse", "--is-inside-work-tree"]);
        return out.trim() === "true";
      } catch {
        return false;
      }
    },
    async branch() {
      try {
        const out = await runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
        const value = out.trim();
        return value && value !== "HEAD" ? value : undefined;
      } catch {
        return undefined;
      }
    },
    async status(): Promise<WorkflowGitStatusEntry[]> {
      const out = await runGit(["status", "--porcelain=v1", "-uall"]);
      const entries: WorkflowGitStatusEntry[] = [];
      for (const line of out.split("\n")) {
        if (line.length < 4) continue;
        const index = line[0] ?? " ";
        const worktree = line[1] ?? " ";
        const path = line.slice(3).trim();
        if (!path) continue;
        entries.push({ path, index, worktree });
      }
      return entries;
    },
    async log(options = {}): Promise<WorkflowGitCommitEntry[]> {
      const limit = Math.max(1, Math.min(options.limit ?? 10, 100));
      const out = await runGit(["log", `-${limit}`, "--format=%H%x1f%s%x1f%an%x1f%aI%x1e"]).catch(
        () => "",
      );
      return out
        .split("\x1e")
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
          const [hash = "", subject = "", author = "", date = ""] = chunk.split("\x1f");
          return { hash, subject, author, date };
        });
    },
    async diff(options = {}): Promise<string> {
      const args = ["diff"];
      if (options.staged) args.push("--cached");
      if (options.stat) args.push("--stat");
      args.push("--", ".");
      const out = await runGit(args).catch(() => "");
      const maxChars = options.maxChars ?? 32_000;
      return out.length > maxChars ? out.slice(0, maxChars) : out;
    },
    run: runGit,
  };
}

export function createFsApi(cwd: string | undefined): WorkflowFsApi {
  const requireCwd = () => {
    if (!cwd) throw new Error("FS API требует открытый проект (projectId / cwd).");
    return cwd;
  };
  return {
    async read(relativePath) {
      const target = await resolveSafePath(requireCwd(), relativePath);
      return readFile(target, "utf8");
    },
    async write(relativePath, content) {
      const target = await resolveSafePath(requireCwd(), relativePath);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
    },
    async exists(relativePath) {
      try {
        const target = await resolveSafePath(requireCwd(), relativePath);
        await access(target);
        return true;
      } catch {
        return false;
      }
    },
    async list(relativePath = ".") {
      const target = await resolveSafePath(requireCwd(), relativePath);
      return readdir(target);
    },
  };
}
