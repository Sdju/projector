export type DesktopAction = "show" | "toggle" | "tray" | "quit";

export interface ProcessInfo {
  pid: number;
  parent: number;
  name: string;
  started: string;
  state: string;
  /** Process group and terminal foreground group. Absent where the OS has no such concept. */
  group: number | null;
  foreground: number | null;
}

export interface DesktopPalette {
  show(): Promise<void>;
  toggle(): Promise<void>;
  invokeSelected(toggle?: boolean): Promise<void>;
  openPage(path: string): void;
  quitProjector(): Promise<void>;
  restartProjector(): Promise<void>;
  dispose(): void;
}

export interface ResidentOptions {
  dataDirectory: string;
  /** Browser-only shell: tray and hotkey run without loading GTK. */
  webPalette?: boolean;
  createPalette(baseUrl: string): Promise<DesktopPalette>;
}

/** Identifies one entry in the OS secret store. */
export interface SecretKey {
  service: string;
  account: string;
}

/** Shell intent; host and container adapters independently choose their executable and argv. */
export type ShellLaunch =
  | { kind: "interactive" }
  | { kind: "command"; command: string }
  | { kind: "program"; executable: string };

export type {
  AgentProcessSpec,
  AgentLaunch,
  AgentHostSpec,
  AgentProcess,
  AskpassSpec,
  AskpassScript,
  SpawnProcessSpec,
  ProcessRunOptions,
  ExecFileOptions,
  ExecOptions,
  ExecFileSyncOptions,
  ExecFileResult,
} from "../os-posix/index.ts";

/**
 * How this machine can bring its Docker daemon up. `command` is run without a shell; without it the
 * daemon cannot be started unattended and `manual` tells the user what to do.
 */
export interface DockerStartPlan {
  label: string;
  command?: string;
  args?: string[];
  manual?: string;
}
