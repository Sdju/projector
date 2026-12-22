import { createHash } from "node:crypto";
import { join } from "node:path";
import { createJsonStore } from "../atomic-files/index.ts";
import { workflowsRootDir } from "./store.ts";

type Defaults = Record<string, Record<string, unknown>>;

function defaultsFile(projectId?: string) {
  const key = projectId ? createHash("sha256").update(projectId).digest("hex") : "global";
  return join(workflowsRootDir(), "defaults", key + ".json");
}

const storeFor = (projectId?: string) =>
  createJsonStore<Defaults>({
    file: () => defaultsFile(projectId),
    empty: () => ({}),
    parse: (raw) =>
      raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Defaults) : {},
  });

export async function readWorkflowDefaults(projectId?: string): Promise<Defaults> {
  return storeFor(projectId).read({ onBroken: "reject" });
}

export async function writeWorkflowDefaults(
  projectId: string | undefined,
  workflowId: string,
  input: Record<string, unknown> | null,
) {
  await storeFor(projectId).update((current) => {
    if (input === null) delete current[workflowId];
    else current[workflowId] = input;
  });
}
