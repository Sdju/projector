import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import setup from "./global-setup.mjs";

test("test root fits nested Unix sockets and teardown removes leftover worker files", async () => {
  const base = join(tmpdir(), "long-temporary-directory-for-the-test-runner");
  await mkdir(base);
  const provide = vi.fn();
  vi.stubEnv("TMPDIR", base);
  const cleanup = await setup({ provide }).finally(() => vi.unstubAllEnvs());
  const root = provide.mock.calls[0][1];
  try {
    const worker = join(root, "f-123456");
    await mkdir(worker);
    await writeFile(join(worker, "leftover"), "");
    if (process.platform !== "win32") {
      const socket = join(worker, "projector-resident-pipe-123456", "resident.sock");
      expect(Buffer.byteLength(socket)).toBeLessThan(100);
    }
  } finally {
    await cleanup();
  }
  expect(existsSync(root)).toBe(false);
});
