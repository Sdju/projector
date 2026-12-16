import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createConfig } from "@o-feod/oxlint-structure-plugin/configs";
import feodConfig from "../feod.config.mjs";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
// Run the Oxlint that Vite+ bundles, so the checker and `vp lint` never disagree on rules.
const vitePlusRequire = createRequire(import.meta.resolve("vite-plus/package.json"));
// The `.bin` shim is a shell script. Windows `spawn` reports ENOENT for it, so run the JS entry.
const oxlintBin = join(dirname(vitePlusRequire.resolve("oxlint/package.json")), "bin", "oxlint");
const plugin = fileURLToPath(import.meta.resolve("@o-feod/oxlint-structure-plugin"));
/** Project rules of the same runner; the plugin is also loaded by `vp lint` and `vp check`. */
const projectPlugin = fileURLToPath(new URL("./lint/projector-plugin.mjs", import.meta.url));
const projectRules = {
  "projector/no-direct-icon-import": "error",
  "projector/no-server-global-this": "error",
  "projector/no-vue-style-src": "error",
};
/** Diagnostics this runner owns: FEOD structure and the project rules beside it. */
const ownedPrefixes = ["feod-structure(", "projector("];

/** Run the FEOD rules and the project rules over the configured roots. */
export function checkFeod({ rootDir = projectRoot, config = feodConfig } = {}) {
  const run = prepare(rootDir, config);
  if (!run) return [];
  try {
    const result = spawnSync(process.execPath, [oxlintBin, ...run.args], {
      cwd: rootDir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
    if (result.error) throw result.error;
    return diagnosticsOf(result.status, result.stdout, result.stderr, result.signal);
  } finally {
    rmSync(run.directory, { recursive: true, force: true });
  }
}

/**
 * The same check without blocking the caller's event loop and with a deadline. A dev server runs
 * it beside itself: a slow or crashed oxlint must cost a log line, never the server.
 */
export function checkFeodAsync({
  rootDir = projectRoot,
  config = feodConfig,
  timeoutMs = 60_000,
} = {}) {
  const run = prepare(rootDir, config);
  if (!run) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [oxlintBin, ...run.args], {
      cwd: rootDir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (action) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rmSync(run.directory, { recursive: true, force: true });
      action();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error(`oxlint не завершился за ${timeoutMs / 1000} с`)));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (status, signal) =>
      finish(() => {
        try {
          resolve(diagnosticsOf(status, stdout, stderr, signal));
        } catch (error) {
          reject(error);
        }
      }),
    );
  });
}

function prepare(rootDir, config) {
  const feod = createConfig(config, { rootDir });
  const roots = Object.keys(config.roots).filter((root) => existsSync(join(rootDir, root)));
  if (!roots.length) return undefined;
  const directory = mkdtempSync(join(tmpdir(), "projector-feod-"));
  const file = join(directory, "oxlint.json");
  writeFileSync(
    file,
    JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: [
        { name: "feod-structure", specifier: plugin },
        { name: "projector", specifier: projectPlugin },
      ],
      rules: { ...feod.rules, ...projectRules },
    }),
  );
  return { directory, args: ["--threads=1", "-c", file, "-f", "json", ...roots] };
}

function diagnosticsOf(status, stdout, stderr, signal) {
  let diagnostics;
  try {
    diagnostics = JSON.parse(stdout).diagnostics;
  } catch {
    throw new Error(`oxlint failed (${signal ?? status}): ${stderr || stdout}`);
  }
  return diagnostics
    .filter((item) => ownedPrefixes.some((prefix) => item.code?.startsWith(prefix)))
    .map((item) => ({
      file: item.filename,
      rule: /^[a-z-]+\((.+)\)$/.exec(item.code)?.[1] ?? item.code,
      message: item.message,
    }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const errors = checkFeod();
  if (errors.length) {
    console.error(errors.map((item) => `${item.file}: ${item.message} [${item.rule}]`).join("\n"));
    process.exitCode = 1;
  } else console.log("FEOD: boundaries, entries, cycles, size limits and project rules checked.");
}
