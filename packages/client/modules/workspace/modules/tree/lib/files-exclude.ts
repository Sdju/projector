import { ref } from "vue";
import {
  defaultFilesExclude,
  type FilesExcludeMap,
} from "@ai-projector/core/modules/workspace/index.ts";
import { invalidateFilesExcludeCache } from "../../../../workspace-api/index.ts";

export const filesExcludeRevision = ref(0);

export function bumpFilesExcludeRevision() {
  invalidateFilesExcludeCache();
  filesExcludeRevision.value++;
}

export function enabledExcludePatterns(exclude: FilesExcludeMap): string[] {
  return Object.entries(exclude)
    .filter(([, enabled]) => enabled)
    .map(([pattern]) => pattern)
    .sort((a, b) => a.localeCompare(b));
}

export { defaultFilesExclude };
