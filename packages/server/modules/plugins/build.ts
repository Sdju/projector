import { readFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { os } from "@ai-projector/core/modules/os/index.ts";

const BUILD_TIMEOUT_MS = 120_000;
const OUTPUT_LIMIT = 4_000;

function tail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > OUTPUT_LIMIT ? trimmed.slice(-OUTPUT_LIMIT) : trimmed;
}

function buildEnv(source: string): NodeJS.ProcessEnv {
  const binDir = join(source, "node_modules", ".bin");
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";
  const currentPath = process.env[pathKey];
  return {
    ...process.env,
    [pathKey]: currentPath ? `${binDir}${delimiter}${currentPath}` : binDir,
    CI: "1",
    NO_COLOR: "1",
  };
}

export async function installPluginBuildDependencies(source: string): Promise<void> {
  await os.tools.execFile(
    "npm",
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false"],
    {
      cwd: source,
      timeout: BUILD_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, CI: "1", NO_COLOR: "1" },
    },
  );
}

/** Runs the package's own `projector.build` in its source folder; the action is always user-initiated. */
export async function buildPluginSource(source: string): Promise<void> {
  const raw = await readFile(join(source, "package.json"), "utf8");
  const pkg = JSON.parse(raw) as { projector?: { build?: unknown } };
  const command = pkg.projector?.build;
  if (typeof command !== "string" || !command.trim())
    throw new Error("В манифесте нет projector.build");
  try {
    await os.tools.exec(command, {
      cwd: source,
      timeout: BUILD_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env: buildEnv(source),
    });
  } catch (error) {
    const details = error as { stdout?: string; stderr?: string; message?: string };
    const output = tail(`${details.stdout ?? ""}${details.stderr ?? ""}`);
    throw new Error(
      output
        ? `Сборка плагина не удалась: ${output}`
        : (details.message ?? "Сборка плагина не удалась"),
    );
  }
}
