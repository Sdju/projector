import { closeSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { os } from "@ai-projector/core/modules/os/index.ts";
import {
  appPort,
  dataDir,
  openLog,
  serverLogPath,
} from "@ai-projector/core/modules/app-paths/index.ts";
import {
  RESTART_PROJECTS_ENV,
  captureRunningProjects,
  isProcessActive,
  parseRestartProjects,
  serializeRestartProjects,
  type ProcessSnapshot,
} from "@ai-projector/core/modules/project/index.ts";
import { getSnapshot, listSnapshots, startProject } from "../processes/index.ts";
import { loadProjects } from "../projects/index.ts";
import { quitDesktop } from "../window/index.ts";
import { readHotState, setHotState } from "../hot-state/index.ts";

export function buildRestartEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  snapshots: readonly ProcessSnapshot[] = listSnapshots(),
  port = appPort(),
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv, PROJECTOR_PORT: String(port) };
  const running = serializeRestartProjects(captureRunningProjects(snapshots));
  if (running) env[RESTART_PROJECTS_ENV] = running;
  else delete env[RESTART_PROJECTS_ENV];
  return env;
}

export interface RestoreRestartedProjectsOptions {
  env?: NodeJS.ProcessEnv;
  before?: Promise<unknown>;
  loadProjects?: typeof loadProjects;
  getSnapshot?: typeof getSnapshot;
  startProject?: typeof startProject;
  force?: boolean;
}

/**
 * Restores projects that were running right before an explicit Projector restart.
 * Consumes `PROJECTOR_RESTART_PROJECTS` synchronously before any await so child processes,
 * terminals, and future non-restart startups never inherit it.
 */
export async function restoreRestartedProjects(
  options: RestoreRestartedProjectsOptions = {},
): Promise<string[]> {
  if (!options.force) {
    if (readHotState<boolean>("projectorRestartProjectsRestored")) return [];
    setHotState("projectorRestartProjectsRestored", true);
  }
  const env = options.env ?? process.env;
  const raw = env[RESTART_PROJECTS_ENV];
  delete env[RESTART_PROJECTS_ENV];
  const entries = parseRestartProjects(raw);
  if (entries.length === 0) return [];
  if (options.before) await options.before.catch(() => undefined);
  const load = options.loadProjects ?? loadProjects;
  const snapshotOf = options.getSnapshot ?? getSnapshot;
  const start = options.startProject ?? startProject;
  const projects = await load();
  const byId = new Map(projects.map((project) => [project.id, project]));
  const started: string[] = [];
  for (const entry of entries) {
    const project = byId.get(entry.projectId);
    if (!project) continue;
    const current = snapshotOf(project.id, entry.commandId);
    if (isProcessActive(current.status)) continue;
    try {
      start(project, entry.commandId, "server");
      if (!started.includes(project.id)) started.push(project.id);
    } catch (error) {
      console.error(
        `Перезапуск проекта «${project.name}»:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return started;
}

async function prepareRestart(url: string): Promise<void> {
  const nativePid = await os.desktopPid("dev.projector.Launcher");
  mkdirSync(dataDir(), { recursive: true });
  const log = openLog(serverLogPath(), { rotate: false });
  const child = (() => {
    try {
      return os.tools.spawnProcess({
        command: process.execPath,
        args: [
          fileURLToPath(new URL("../../../cli/app/restart.ts", import.meta.url)),
          String(process.pid),
          String(nativePid ?? ""),
        ],
        detached: true,
        stdio: ["ignore", log, log, "ipc"],
        env: buildRestartEnv(),
      });
    } finally {
      closeSync(log);
    }
  })();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Не удалось подготовить перезапуск Projector"));
    }, 5000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Перезапуск не подготовлен (${code})`));
    });
    child.once("message", (message) => {
      clearTimeout(timer);
      if (message !== "READY") {
        child.kill();
        reject(new Error("Некорректный ответ процесса перезапуска"));
        return;
      }
      child.unref();
      resolve();
    });
  });
  await quitDesktop(url);
}

/** Survives config reloads and coalesces concurrent clicks into one successor. */
export function restartProjector(url: string): Promise<void> {
  const current = readHotState<Promise<void>>("projectorRestart");
  if (current) return current;
  const next = prepareRestart(url).catch((error) => {
    setHotState("projectorRestart", undefined);
    throw error;
  });
  return setHotState("projectorRestart", next);
}
