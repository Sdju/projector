import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, inject, vi } from "vite-plus/test";

// Each file runs in its own fork. Include fixtures using os.tmpdir() and their children.
const directory = await mkdtemp(join(inject("testRoot"), "f-"));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = directory;
process.env.PROJECTOR_TEST_ROOT = directory;
process.env.XDG_DATA_HOME = join(directory, "data");

afterEach(() => vi.useRealTimers());
// Windows locks open SQLite files until the fork exits. Let global teardown remove
// these directories after worker shutdown instead of retrying inside the owning fork.
if (process.platform !== "win32")
  afterAll(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
