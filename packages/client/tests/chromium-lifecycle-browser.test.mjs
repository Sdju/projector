import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect, test, vi } from "vite-plus/test";
import { chromium } from "../../../tests/fixtures/chromium-driver.mjs";

test(
  "Chromium exits when its test worker is killed without teardown",
  {
    skip: !chromium || process.platform !== "linux",
  },
  async () => {
    const worker = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
          import { writeSync } from "node:fs";
          import { tmpdir } from "node:os";
          import { createChromiumProcess } from "./tests/fixtures/chromium-driver.mjs";
          const browser = await createChromiumProcess(tmpdir());
          writeSync(1, String(browser.pid));
          process.kill(process.pid, "SIGKILL");
        `,
      ],
      { encoding: "utf8", timeout: 25000, killSignal: "SIGKILL" },
    );
    expect(worker.error).toBeUndefined();
    expect(worker.signal, worker.stderr).toBe("SIGKILL");
    expect(worker.stdout).toMatch(/^\d+$/);
    const pid = Number(worker.stdout);
    const isTestBrowser = () => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(
          `--user-data-dir=${tmpdir()}/chromium-`,
        );
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    };
    try {
      await vi.waitFor(() => expect(existsSync(`/proc/${pid}`)).toBe(false), { timeout: 5000 });
    } finally {
      if (isTestBrowser()) process.kill(pid, "SIGTERM");
    }
  },
);
