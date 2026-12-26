import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { createJsonStore } from "../atomic-files/index.ts";

export type LaunchUsageMap = Record<string, { count: number; last: number }>;

const store = createJsonStore<LaunchUsageMap>({
  file: () => join(dataDir(), "launcher-usage.json"),
  empty: () => Object.create(null),
  parse: (raw) => {
    const result: LaunchUsageMap = Object.create(null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
    for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const { count, last } = entry as Record<string, unknown>;
      if (typeof count === "number" && typeof last === "number") result[id] = { count, last };
    }
    return result;
  },
  onReadError: () => Object.create(null),
});

export const readLaunchUsage = () => store.read();

export async function recordLaunchUsage(id: string): Promise<void> {
  await store.update((usage) => {
    usage[id] = { count: (usage[id]?.count ?? 0) + 1, last: Date.now() };
  });
}
