import childProcess from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";

import type {
  ExecFileOptions,
  ExecFileResult,
  ExecFileSyncOptions,
  ExecOptions,
  ProcessRunOptions,
  SpawnProcessSpec,
} from "../../../os-posix/index.ts";

function resolveExecutable(file: string, options: ProcessRunOptions) {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const variable = (name: string) =>
    env[
      Object.keys(env)
        .sort()
        .find((key) => key.toUpperCase() === name) ?? name
    ];
  const directories = /[\\/]/.test(file)
    ? [""]
    : (variable("PATH") ?? process.env.PATH ?? "").split(";").filter(Boolean);
  const extensions = /\.[A-Za-z0-9]+$/.test(file)
    ? [""]
    : (variable("PATHEXT") ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean);
  for (const directory of directories)
    for (const extension of extensions) {
      const candidate = resolve(cwd, directory.replace(/^"|"$/g, ""), file + extension);
      if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  return file;
}

// Keep metacharacters inside quotes on both cmd passes (including the shim's %*).
function quoteShimArg(value: string) {
  return '"' + value.replace(/(\\*)"/g, '$1$1""').replace(/(\\+)$/, "$1$1") + '"';
}

function commandThroughShell(command: string, args: readonly string[], options: ProcessRunOptions) {
  const file = resolveExecutable(command, options);
  let env = options.env;
  if (options.shell === false || (!options.shell && !/\.(cmd|bat)$/i.test(file)))
    return { file, args: [...args], verbatim: false, env };
  let line = [file, ...args].map(quoteShimArg).join(" ");
  // cmd expands %NAME% even in quotes, but doesn't rescan the replacement.
  if (line.includes("%")) {
    env = { ...(env ?? process.env), PROJECTOR_LITERAL_PERCENT: "%" };
    line = line.replaceAll("%", "%PROJECTOR_LITERAL_PERCENT%");
  }
  return {
    file: process.env.ComSpec || "cmd.exe",
    args: ["/d", "/v:off", "/s", "/c", '"' + line + '"'],
    verbatim: true,
    env,
  };
}

function hidden(visible: boolean | undefined): boolean {
  return visible !== true;
}

/** Starts a caller-defined process with the stdio it asked for; no background console window. */
export function spawnProcess(spec: SpawnProcessSpec) {
  if (spec.shell === true) {
    return childProcess.spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env as NodeJS.ProcessEnv | undefined,
      stdio: spec.stdio,
      shell: true,
      detached: spec.detached,
      windowsHide: hidden(spec.visible),
    });
  }
  const launch = commandThroughShell(spec.command, spec.args, spec);
  return childProcess.spawn(launch.file, launch.args, {
    cwd: spec.cwd,
    env: launch.env as NodeJS.ProcessEnv | undefined,
    stdio: spec.stdio,
    shell: false,
    detached: spec.detached,
    windowsHide: hidden(spec.visible),
    windowsVerbatimArguments: launch.verbatim,
  });
}

function runExecFile<T>(
  command: string,
  args: readonly string[],
  options: ExecFileOptions,
  callback: (error: childProcess.ExecFileException | null, stdout: T, stderr: T) => void,
) {
  const { visible, shell: _shell, ...nodeOptions } = options;
  const launch = commandThroughShell(command, args, options);
  childProcess.execFile(
    launch.file,
    launch.args,
    {
      ...nodeOptions,
      env: launch.env,
      shell: false,
      windowsHide: hidden(visible),
      windowsVerbatimArguments: launch.verbatim,
    } as childProcess.ExecFileOptions,
    callback as never,
  );
}

/** Runs a command with hidden console by default; `.cmd`/`.bat` shims work without caller checks. */
export function execFile(
  command: string,
  args: readonly string[],
  options: ExecFileOptions & { encoding: "buffer" },
): Promise<ExecFileResult<Buffer>>;
export function execFile(
  command: string,
  args: readonly string[],
  options?: ExecFileOptions,
): Promise<ExecFileResult<string>>;
export function execFile(
  command: string,
  args: readonly string[],
  options: ExecFileOptions = {},
): Promise<ExecFileResult<unknown>> {
  return new Promise((resolve, reject) => {
    runExecFile(command, args, options, (error, stdout, stderr) => {
      if (error) {
        const failure = error as Error & { stdout?: unknown; stderr?: unknown };
        failure.stdout ??= stdout;
        failure.stderr ??= stderr;
        reject(failure);
      } else resolve({ stdout, stderr });
    });
  });
}

/** Runs a command string through cmd.exe with a hidden console. */
export function exec(command: string, options: ExecOptions = {}): Promise<ExecFileResult<string>> {
  const { visible, shell: _shell, ...nodeOptions } = options;
  return new Promise((resolve, reject) => {
    childProcess.exec(
      command,
      {
        ...nodeOptions,
        windowsHide: hidden(visible),
      },
      (error, stdout, stderr) => {
        if (error) {
          const failure = error as Error & { stdout?: unknown; stderr?: unknown };
          failure.stdout ??= stdout;
          failure.stderr ??= stderr;
          reject(failure);
        } else resolve({ stdout, stderr });
      },
    );
  });
}

/** Synchronous variant of `execFile` with a hidden console. */
export function execFileSync(
  command: string,
  args: readonly string[],
  options: ExecFileSyncOptions = {},
): string {
  const { visible, shell: _shell, ...nodeOptions } = options;
  const launch = commandThroughShell(command, args, options);
  const output = childProcess.execFileSync(launch.file, launch.args, {
    encoding: "utf8",
    ...nodeOptions,
    env: launch.env,
    shell: false,
    windowsHide: hidden(visible),
    windowsVerbatimArguments: launch.verbatim,
  } as childProcess.ExecFileSyncOptions);
  return output === null ? "" : String(output);
}
