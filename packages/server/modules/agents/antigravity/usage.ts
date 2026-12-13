import { os } from "@ai-projector/core/modules/os/index.ts";
import type { AntigravityUsage } from "@ai-projector/core/modules/agents-integration/antigravity/index.ts";
import { agentEnv } from "../../agent/index.ts";
import { acpTerminalExecutable, launchOverride, mergeLaunchEnv } from "../acp/index.ts";
import { parseAntigravityCliUsage } from "./usage-parse.ts";

export { parseAntigravityCliUsage, parseAntigravityResetTime } from "./usage-parse.ts";

const TIMEOUT_MS = 45_000;
/** An old CLI answers on the second invocation: the provider waits for both runs. */
export const ANTIGRAVITY_USAGE_TIMEOUT_MS = 2 * TIMEOUT_MS + 5_000;
const MAX_OUTPUT_BYTES = 512 * 1024;
/** `agy usage --json` reads the account quota locally: no turn, no tokens, no conversation row. */
const SUBCOMMAND_ARGS = ["usage", "--json"];
/** Older CLIs answer the prompt form the same way; `/usage` expands locally in print mode. */
const PROMPT_ARGS = ["-p", "/usage", "--output-format", "json"];

const host = globalThis as typeof globalThis & {
  /** `false` once a CLI without `usage` answered: this install needs the prompt form. */
  projectorAntigravityUsageSubcommand?: boolean;
};

function scrubApiKeys(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const cleaned: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    const upper = process.platform === "win32" ? key.toUpperCase() : key;
    if (upper === "GEMINI_API_KEY" || upper === "GOOGLE_API_KEY") continue;
    cleaned[key] = value;
  }
  return cleaned;
}

/** Runs one `agy` invocation with bounded timeout and output cap; `label` names it in errors. */
async function runAgy(args: string[], label: string, timeoutMs: number): Promise<string> {
  const override = launchOverride("antigravity");
  const baseEnv = scrubApiKeys(await os.tools.agentEnv(agentEnv()));
  const env = mergeLaunchEnv(baseEnv, override?.env);
  const command = acpTerminalExecutable("antigravity", "agy");

  return new Promise((resolve, reject) => {
    const child = os.tools.spawnProcess({
      command,
      args,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: os.platform === "win32" && !command.includes("/") && !command.includes("\\"),
    });
    if (!child.stdout || !child.stderr) {
      child.kill();
      reject(new Error("Antigravity CLI (agy) недоступен"));
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error?: Error, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        child.kill();
        const killTimer = setTimeout(() => child.kill("SIGKILL"), 1000);
        killTimer.unref();
        child.once("close", () => clearTimeout(killTimer));
        reject(error);
      } else {
        resolve(text ?? "");
      }
    };
    const timer = setTimeout(() => finish(new Error(`agy ${label} не ответил вовремя`)), timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_BYTES) finish(new Error(`Ответ agy ${label} слишком большой`));
    });
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") finish(new Error("Antigravity CLI (agy) не найден в PATH"));
      else finish(new Error(`Antigravity CLI недоступен: ${error.message}`));
    });
    child.once("close", (code) => {
      if (code === 0) {
        finish(undefined, stdout);
        return;
      }
      const tail = (stderr.trim() || stdout.trim()).split(/\r?\n/).at(-1);
      finish(
        new Error(
          tail
            ? `agy ${label} завершился с ошибкой: ${tail}`
            : `agy ${label} завершился с кодом ${code ?? "unknown"}`,
        ),
      );
    });
  });
}

/** An old CLI rejects the subcommand instead of answering; only that case retries as a prompt. */
function missingUsageSubcommand(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /unknown (command|flag|shorthand)|unexpected argument|invalid command|flag provided but not defined/i.test(
    message,
  );
}

/** Some CLIs print their own help with exit code 0 for an unknown subcommand. */
function looksLikeCliHelp(output: string): boolean {
  return /^\s*Usage:\s*agy\b/i.test(output);
}

/**
 * Reads the account quota once with the official CLI: `agy usage --json` (1.5.22+), falling back
 * to `agy -p "/usage" --output-format json` on older installs. Both forms answer locally — no
 * agent turn, no tokens, no conversation row in the native history.
 */
export async function runAntigravityUsageCommand(timeoutMs = TIMEOUT_MS): Promise<string> {
  if (host.projectorAntigravityUsageSubcommand !== false) {
    try {
      const output = await runAgy(SUBCOMMAND_ARGS, "usage --json", timeoutMs);
      if (!looksLikeCliHelp(output)) {
        host.projectorAntigravityUsageSubcommand = true;
        return output;
      }
      host.projectorAntigravityUsageSubcommand = false;
    } catch (error) {
      if (!missingUsageSubcommand(error)) throw error;
      host.projectorAntigravityUsageSubcommand = false;
    }
  }
  return runAgy(PROMPT_ARGS, '"/usage"', timeoutMs);
}

/** One measured answer for the background watch; failures become an `unavailable` snapshot. */
export async function readAntigravityUsage(
  runner: () => Promise<string> = () => runAntigravityUsageCommand(),
): Promise<AntigravityUsage> {
  try {
    const windows = parseAntigravityCliUsage(await runner());
    return windows
      ? { status: "ready", windows, checkedAt: Date.now(), message: null }
      : {
          status: "unavailable",
          windows: null,
          checkedAt: Date.now(),
          message: "Не удалось разобрать ответ agy usage",
        };
  } catch (error) {
    return {
      status: "unavailable",
      windows: null,
      checkedAt: Date.now(),
      message: error instanceof Error ? error.message : "Antigravity CLI недоступен",
    };
  }
}
