import { parseOpenCodeGoUsage } from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import { createUsageCache } from "../_/usage-cache.ts";
import type { OpenCodeUsage } from "@ai-projector/core/modules/agents-integration/opencode/index.ts";
import { readGoUsage } from "./client.ts";

export function goWindows(payload: unknown): OpenCodeUsage["windows"] {
  return parseOpenCodeGoUsage(payload);
}

const globalState = globalThis as typeof globalThis & {
  projectorOpenCodeUsage?: { value?: OpenCodeUsage; pending?: Promise<OpenCodeUsage> };
};
const state = (globalState.projectorOpenCodeUsage ??= {});

/** One poll for all windows, including during HMR; credentials stay on the server. */
export const openCodeUsage = createUsageCache(state, async (): Promise<OpenCodeUsage> => {
  try {
    const windows = goWindows(await readGoUsage());
    return {
      status: windows ? "ready" : "unavailable",
      windows,
      checkedAt: Date.now(),
      message: windows ? null : "Лимиты OpenCode Go недоступны",
    };
  } catch (error) {
    return {
      status: "unavailable",
      windows: null,
      checkedAt: Date.now(),
      message: error instanceof Error ? error.message : "OpenCode Go недоступен",
    };
  }
});
