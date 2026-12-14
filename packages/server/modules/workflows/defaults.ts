import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withFileLock, writeFileAtomic } from "../atomic-files/index.ts";
import { workflowsRootDir } from "./store.ts";

type Defaults = Record<string, Record<string, unknown>>;

function defaultsFile(projectId?: string) {
  const key = projectId ? createHash("sha256").update(projectId).digest("hex") : "global";
  return join(workflowsRootDir(), "defaults", key + ".json");
}

export async function readWorkflowDefaults(projectId?: string): Promise<Defaults> {
  try {
    return JSON.parse(await readFile(defaultsFile(projectId), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function writeWorkflowDefaults(
  projectId: string | undefined,
  workflowId: string,
  input: Record<string, unknown> | null,
) {
  const file = defaultsFile(projectId);
  await withFileLock(file, async () => {
    const current = await readWorkflowDefaults(projectId);
    if (input === null) delete current[workflowId];
    else current[workflowId] = input;
    await writeFileAtomic(file, JSON.stringify(current, null, 2) + "\n");
  });
}
