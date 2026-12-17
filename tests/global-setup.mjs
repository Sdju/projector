import { realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default async function setup(project) {
  // Match the server's real paths (Windows 8.3 names and macOS /var symlink).
  // Leave room for the worker directory and nested Unix sockets (resident.sock,
  // agent hosts). macOS runners start with a deeply nested TMPDIR.
  const base = realpathSync.native(tmpdir());
  // Reserve 80 bytes for the run, fork and socket names within a 100-byte path.
  const parent =
    process.platform !== "win32" && Buffer.byteLength(base) + 80 > 100
      ? realpathSync.native("/tmp")
      : base;
  const root = await mkdtemp(join(parent, "projector-tests-"));
  project.provide("testRoot", root);
  // Also covers skipped suites, failed imports and workers that exited before afterAll.
  return () => rm(root, { recursive: true, force: true, maxRetries: 5 });
}
