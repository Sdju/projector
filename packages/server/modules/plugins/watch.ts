import { watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";

/** A burst of file writes is one discovery pass; hashing the packages is not free. */
const DELAY_MS = 400;

const host = globalThis as typeof globalThis & {
  projectorPluginDirectoryWatches?: Map<string, () => void>;
};
const watches = (host.projectorPluginDirectoryWatches ??= new Map());

/**
 * Watches the plugin root and re-reads the catalog after files change. Without it a changed
 * package keeps its old trust state until the user opens the plugins page: the agent silently
 * disappears from the chat and only a diagnostic inside settings explains why. Discovery updates
 * the inbox notices and unregisters code whose trust was revoked.
 */
export function watchPluginDirectory(
  directoryPath: () => string,
  discover: () => Promise<unknown>,
  scope = "",
): () => void {
  if (watches.has(scope)) return () => undefined;

  let directory: FSWatcher | undefined;
  let parent: FSWatcher | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  let stopped = false;

  function schedule(): void {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void scan();
    }, DELAY_MS);
    timer.unref?.();
  }

  async function scan(): Promise<void> {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await discover();
    } catch (error) {
      console.error(
        "Плагины:",
        error instanceof Error ? error.message : "не удалось перечитать каталог",
      );
    } finally {
      running = false;
      if (!stopped && again) {
        again = false;
        schedule();
      }
    }
  }

  const watchParent = (): void => {
    if (stopped || parent) return;
    try {
      const path = directoryPath();
      parent = watch(dirname(path), { persistent: false }, (_event, name) => {
        if (name !== basename(path)) return;
        attach();
        schedule();
      });
      parent.on("error", () => {
        parent?.close();
        parent = undefined;
      });
    } catch {
      // The data directory is created by the server before this runs; a missing one is not fatal.
    }
  };

  function attach(): void {
    if (stopped) return;
    directory?.close();
    directory = undefined;
    try {
      directory = watch(directoryPath(), { recursive: true, persistent: false }, (_event, name) => {
        // Per-package storage lives under `data/`, project plugin copies under `projects/`:
        // a settings or trust write must not re-read and re-hash every installed package.
        if (
          !scope &&
          typeof name === "string" &&
          ["data", "projects"].includes(name.split(/[\\/]/, 1)[0] ?? "")
        )
          return;
        schedule();
      });
      directory.on("error", () => {
        directory?.close();
        directory = undefined;
        watchParent();
      });
    } catch {
      watchParent();
    }
  }

  attach();
  watchParent();
  const stop = (): void => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = undefined;
    directory?.close();
    parent?.close();
    directory = undefined;
    parent = undefined;
    if (watches.get(scope) === stop) watches.delete(scope);
  };
  watches.set(scope, stop);
  return stop;
}
