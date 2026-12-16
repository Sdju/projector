import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import type { Project } from "@ai-projector/core/modules/project/index.ts";
import { os, bashShellLaunch, type ShellLaunch } from "@ai-projector/core/modules/os/index.ts";
import { trustedDevcontainer } from "./state.ts";

const OS_ENTRY = new URL("../../../core/modules/os/index.ts", import.meta.url).href;

const SCRIPT = (osEntry: string) => `
const [cli, workspace, config, ...command] = process.argv.slice(1);
const options = ["--workspace-folder", workspace, "--config", config];
let spawnProcess;
const run = (args, stdio = "inherit") =>
  new Promise((resolve, reject) => {
    const child = spawnProcess({ command: process.execPath, args, stdio });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code));
  });
(async () => {
  try {
    ({ os: { tools: { spawnProcess } } } = await import(${JSON.stringify(osEntry)}));
    const up = await run([cli, "up", ...options], ["inherit", "ignore", "inherit"]);
    if (up !== 0) {
      console.error("devcontainer up завершился с ошибкой");
      process.exit(up || 1);
    }
    const result = await run([cli, "exec", ...options, ...command]);
    process.exit(result ?? 1);
  } catch (error) {
    console.error(error?.message || "devcontainer не запустился");
    process.exit(1);
  }
})();
`;

/**
 * Runs `command` inside the project's dev container, building it first when needed.
 * Only for configs the user trusted in their current form; undefined otherwise.
 */
/** Where the CLI mounts the project: `workspaceFolder`, else `/workspaces/<folder name>`. */
export function containerWorkspace(config: Record<string, unknown>, root: string) {
  const name = basename(root);
  const custom = config.workspaceFolder;
  if (typeof custom === "string" && custom.startsWith("/"))
    return custom.replaceAll("${localWorkspaceFolderBasename}", name).replace(/\/+$/, "");
  return `/workspaces/${name}`;
}

export function devcontainerLaunch(project: Project, shell: ShellLaunch) {
  const config = trustedDevcontainer(project);
  if (!config) return undefined;
  const cli = createRequire(import.meta.url).resolve("@devcontainers/cli/devcontainer.js");
  const command = bashShellLaunch(shell);
  return {
    ...os.tools.ptyCommand(process.execPath, [
      "--input-type=commonjs",
      "-e",
      SCRIPT(OS_ENTRY),
      cli,
      realpathSync(project.path),
      config.file,
      command.file,
      ...command.args,
    ]),
    title: `Dev Container · ${project.name}`,
    workspace: containerWorkspace(config.config, realpathSync(project.path)),
  };
}
