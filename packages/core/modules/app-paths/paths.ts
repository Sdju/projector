import { os } from "../os/index.ts";
import { lstatSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

export const APP_PORT = 4177;
export const APP_HOST = "localhost";
export const APP_CLASS = "Projector";
export const APP_NAME = "projector";

// Shared across Vite runtime generations. Only the HTTP listener sets it.
const runtime = globalThis as typeof globalThis & { projectorAppPort?: number };

export function setAppPort(port: number): void {
  runtime.projectorAppPort = port;
}

export function appPort(): number {
  return runtime.projectorAppPort ?? APP_PORT;
}

export function configuredAppPort(): number {
  const port = Number(process.env.PROJECTOR_PORT);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : APP_PORT;
}

export function appUrl(port = appPort()): string {
  return `http://${APP_HOST}:${port}`;
}

export function projectAppUrl(id: string, commandId?: string): string {
  const url = `${appUrl()}/api/projects/${encodeURIComponent(id)}/app`;
  return commandId ? `${url}?${new URLSearchParams({ commandId })}` : url;
}

export function dataDir(): string {
  const directory = join(os.dataHome(), APP_NAME);
  // Vitest can start from a package without loading the workspace setup.
  // Check each lookup because fixtures can change XDG_DATA_HOME after import.
  const root = process.env.PROJECTOR_TEST_ROOT;
  if (process.env.VITEST || root !== undefined) {
    const home = process.env.XDG_DATA_HOME;
    const error = () =>
      new Error(
        "Projector: нет изолированного тестового профиля. Запустите vp test из корня репозитория.",
      );
    if (!root || !isAbsolute(root) || !home || !isAbsolute(home)) throw error();
    const path = relative(root, directory);
    if (!path || isAbsolute(path) || path === ".." || path.startsWith(".." + sep)) throw error();
    let current = root;
    for (const part of path.split(sep)) {
      current = join(current, part);
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (!stat) break;
      if (stat.isSymbolicLink()) throw error();
    }
  }
  return directory;
}

export function instancePath(): string {
  return join(dataDir(), "instance.json");
}

export function chromeProfileDir(): string {
  return join(dataDir(), "chrome-profile");
}

export function launchLockPath(): string {
  return join(dataDir(), "launch.lock");
}

export function providersPath(): string {
  return join(dataDir(), "providers.json");
}

/** Режим следующего запуска сервера: `dev` или `prod`. */
export function serverModePath(): string {
  return join(dataDir(), "server-mode");
}

/** Режим доступа к серверу: `local` или `lan`. */
export function networkModePath(): string {
  return join(dataDir(), "network-mode");
}

/** Хеш пароля доступа по локальной сети (scrypt `salt:hash`). */
export function lanPasswordPath(): string {
  return join(dataDir(), "lan-password");
}
