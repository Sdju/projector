import childProcess from "node:child_process";
import type {
  ExecFileOptions,
  ExecFileResult,
  ExecFileSyncOptions,
  ExecOptions,
} from "./contract.ts";

/**
 * Runs a command and resolves with its captured output; the error keeps `stdout`/`stderr`
 * like Node's `execFile`. Options are read when the call is made so test replacements of
 * `child_process` still apply after the adapter has loaded.
 */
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
  const { visible: _visible, ...nodeOptions } = options;
  return new Promise((resolve, reject) => {
    childProcess.execFile(command, [...args], nodeOptions, (error, stdout, stderr) => {
      if (error) {
        const failure = error as Error & { stdout?: unknown; stderr?: unknown };
        failure.stdout ??= stdout;
        failure.stderr ??= stderr;
        reject(failure);
      } else resolve({ stdout, stderr });
    });
  });
}

/** Runs a command string through the platform shell and captures its output. */
export function exec(command: string, options: ExecOptions = {}): Promise<ExecFileResult<string>> {
  const { visible: _visible, shell: _shell, ...nodeOptions } = options;
  return new Promise((resolve, reject) => {
    childProcess.exec(command, nodeOptions, (error, stdout, stderr) => {
      if (error) {
        const failure = error as Error & { stdout?: unknown; stderr?: unknown };
        failure.stdout ??= stdout;
        failure.stderr ??= stderr;
        reject(failure);
      } else resolve({ stdout, stderr });
    });
  });
}

/** Synchronous variant of `execFile`; returns UTF-8 output as a string. */
export function execFileSync(
  command: string,
  args: readonly string[],
  options: ExecFileSyncOptions = {},
): string {
  const { visible: _visible, ...nodeOptions } = options;
  const output = childProcess.execFileSync(command, [...args], {
    encoding: "utf8",
    ...nodeOptions,
  });
  return output === null ? "" : String(output);
}
