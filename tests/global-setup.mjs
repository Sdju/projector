import { realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default async function setup(project) {
  // Match the server's real paths (Windows 8.3 names and macOS /var symlink).
  const root = await mkdtemp(join(realpathSync.native(tmpdir()), "projector-tests-"));
  project.provide("testRoot", root);
  // Also covers skipped suites, failed imports and workers that exited before afterAll.
  return () => rm(root, { recursive: true, force: true, maxRetries: 5 });
}
