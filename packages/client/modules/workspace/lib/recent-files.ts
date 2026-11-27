import { ref, watch } from "vue";
import { z } from "zod";
import { fileScopeKey, type FileScope } from "@ai-projector/core/modules/workspace/index.ts";
import { useSessionSnapshot } from "../../../common/utilities/session-snapshot.ts";
import type { OpenFile } from "../open-file.ts";

const HISTORY_LIMIT = 80;
const recentFilesSchema = z
  .array(z.object({ path: z.string(), scope: z.string() }))
  .max(HISTORY_LIMIT);

export function commitFileScope(scope?: FileScope): FileScope | undefined {
  if (scope?.kind === "commit") return scope;
  if (scope?.kind === "compare") return { kind: "commit", rev: scope.to };
}

export function useRecentFiles(
  projectId: () => string,
  active: () => OpenFile | undefined,
  defaultScope: () => FileScope | undefined,
  restoring: () => boolean,
) {
  const entries = ref<z.infer<typeof recentFilesSchema>>([]);
  const scopeKey = (scope?: FileScope) => (scope ? fileScopeKey(scope) : "live");
  const session = useSessionSnapshot(
    () => `projector:recent-files:v1:${projectId()}`,
    () => entries.value,
    recentFilesSchema,
  );
  watch(projectId, () => (entries.value = session.read() ?? []), {
    flush: "sync",
    immediate: true,
  });
  watch([active, restoring], ([file, restoring]) => {
    if (
      restoring ||
      !file ||
      file.virtual ||
      file.external ||
      file.localFile ||
      file.commit ||
      file.pull
    )
      return;
    if (file.scope?.kind === "compare") return;
    const scope = scopeKey(commitFileScope(file.scope) ?? defaultScope());
    if (entries.value[0]?.path === file.path && entries.value[0].scope === scope) return;
    entries.value = [
      { path: file.path, scope },
      ...entries.value.filter((item) => item.path !== file.path || item.scope !== scope),
    ].slice(0, HISTORY_LIMIT);
  });
  return (scope?: FileScope) => {
    const key = scopeKey(scope);
    const paths: string[] = [];
    // Keep the encoded list well within the request URL budget, including unicode paths.
    let size = 0;
    for (const entry of entries.value) {
      if (entry.scope !== key) continue;
      size += new URLSearchParams({ recent: JSON.stringify(entry.path) }).toString().length;
      if (size > 4000 || paths.length === 15) break;
      paths.push(entry.path);
    }
    return paths;
  };
}
