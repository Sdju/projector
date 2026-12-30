import { requestJson } from "./request-json.ts";
import { computed, watch, type Ref } from "vue";
import { useAsyncState, useEventListener } from "@vueuse/core";
import type { WorkflowRun } from "@ai-projector/core/modules/workflows/index.ts";

export function useWorkflowEvents(refresh: () => void) {
  if (typeof window !== "undefined")
    useEventListener(window, ["projector:workflows-changed", "projector:events-open"], refresh);
}

export async function fetchWorkflowRun(id: string): Promise<WorkflowRun> {
  const { run } = await requestJson<{ run: WorkflowRun }>(
    "/api/workflows/runs/" + encodeURIComponent(id),
  );
  return run;
}

export function useWorkflowRunLive(runId: Ref<string>) {
  const {
    state,
    isLoading,
    error: failure,
    execute,
  } = useAsyncState(async () => (runId.value ? fetchWorkflowRun(runId.value) : null), null, {
    immediate: false,
    resetOnExecute: false,
    onError: () => {},
  });
  const run = computed(() => (state.value?.id === runId.value ? state.value : null));
  const error = computed(() =>
    failure.value instanceof Error ? failure.value.message : String(failure.value ?? ""),
  );
  const loading = computed(() => !!runId.value && !run.value && isLoading.value);
  const refresh = async () => {
    await execute();
  };
  useWorkflowEvents(refresh);
  watch(runId, refresh, { immediate: true });
  return { run, loading, error, refresh };
}
