export {
  processInfo,
  signalProcess,
  processIdentity,
  listProcesses,
  listProcesses as snapshotProcesses,
  recentProcesses,
  trackConsole,
  untrackConsole,
  descendants,
  descendants as descendantsSync,
  workingDirectory,
  workingDirectories,
} from "./processes.ts";
export {
  moveNoReplace,
  runPython,
  searchFiles,
  runBash,
  runDocker,
  runDockerSync,
  runNodeScript,
  exec,
  execFile,
  execFileSync,
  commandExists,
  commandPath,
  ptyCommand,
  spawnProcess,
  isExecutableFile,
  restrictToOwner,
  restrictToOwnerSync,
} from "./tools.ts";
export { dockerStartPlan } from "./docker.ts";
export {
  configHome,
  dataHome,
  shell,
  shellLaunch,
  desktopPaths,
  pickFolder,
} from "./directories.ts";
export {
  focusAppWindow,
  openWindow,
  openBrowser,
  revealInFileManager,
  openOrFocusApp,
  hidePalette,
  openWebPalette,
  closePalette,
  activateWindow,
  activateSurface,
} from "./windows.ts";
export const catalog = () =>
  import(/* @vite-ignore */ new URL("./catalog.ts", import.meta.url).href) as Promise<
    typeof import("./catalog.ts")
  >;
export const resident = () =>
  import(/* @vite-ignore */ new URL("./resident.ts", import.meta.url).href) as Promise<
    typeof import("./resident.ts")
  >;

export async function desktopPid(service: string): Promise<number | undefined> {
  if (!process.env.DBUS_SESSION_BUS_ADDRESS) return;
  const { sessionBus, call } = await (import(
    /* @vite-ignore */ new URL("./bus.ts", import.meta.url).href
  ) as Promise<typeof import("./bus.ts")>);
  const bus = sessionBus();
  try {
    const reply = await call(
      bus,
      "org.freedesktop.DBus",
      "/org/freedesktop/DBus",
      "org.freedesktop.DBus",
      "GetConnectionUnixProcessID",
      "s",
      [service],
    );
    return reply?.body[0] as number | undefined;
  } catch {
    return;
  } finally {
    bus.disconnect();
  }
}
export async function shortcutStatus() {
  const { shortcutStatus } = await (import(
    /* @vite-ignore */
    new URL("./shortcut.ts", import.meta.url).href
  ) as Promise<typeof import("./shortcut.ts")>);
  const { sessionBus } = await (import(
    /* @vite-ignore */ new URL("./bus.ts", import.meta.url).href
  ) as Promise<typeof import("./bus.ts")>);
  const bus = sessionBus();
  try {
    return await shortcutStatus(bus);
  } finally {
    bus.disconnect();
  }
}
export async function shortcutAvailable(shortcut: string) {
  const { available } = await (import(
    /* @vite-ignore */ new URL("./shortcut.ts", import.meta.url).href
  ) as Promise<typeof import("./shortcut.ts")>);
  const { sessionBus } = await (import(
    /* @vite-ignore */ new URL("./bus.ts", import.meta.url).href
  ) as Promise<typeof import("./bus.ts")>);
  const bus = sessionBus();
  try {
    return await available(bus, shortcut);
  } finally {
    bus.disconnect();
  }
}

export { gitAskpass, publishDirectory, removeAgentHostAddress } from "../../../os-posix/index.ts";
export { installDesktop } from "./install-desktop.ts";

export {
  agentEnv,
  agentLaunch,
  agentHostAddress,
  killAgentTree,
  spawnAgentHost,
  spawnAgentProcess,
} from "../../../os-posix/index.ts";

const secrets = () =>
  import(/* @vite-ignore */ new URL("./secrets.ts", import.meta.url).href) as Promise<
    typeof import("./secrets.ts")
  >;
export const secretsAvailable = async () => (await secrets()).secretsAvailable();
export const getSecret = async (...args: Parameters<typeof import("./secrets.ts").getSecret>) =>
  (await secrets()).getSecret(...args);
export const setSecret = async (...args: Parameters<typeof import("./secrets.ts").setSecret>) =>
  (await secrets()).setSecret(...args);
export const deleteSecret = async (
  ...args: Parameters<typeof import("./secrets.ts").deleteSecret>
) => (await secrets()).deleteSecret(...args);
