import { computed, onBeforeUnmount, reactive, ref, watch, type Ref } from "vue";
import type {
  WorkflowCatalog,
  WorkflowRun,
  WorkflowRunStatus,
  WorkflowRunSummary,
} from "@ai-projector/core/modules/workflows/index.ts";
import { fetchWorkflowCatalog, fetchWorkflowRun, fetchWorkflowRuns } from "../api/client.ts";

interface ProjectWorkflowBucket {
  catalog: WorkflowCatalog | null;
  runs: WorkflowRunSummary[];
  loading: boolean;
  error: string;
  loaded: boolean;
}

const buckets = reactive(new Map<string, ProjectWorkflowBucket>());
const listeners = new Set<() => void>();
let subscribers = 0;
let attached = false;

const notifyListeners = () => {
  for (const listener of listeners) listener();
};

function keyOf(projectId?: string): string {
  return projectId || "__global__";
}

function getBucket(projectId?: string): ProjectWorkflowBucket {
  const key = keyOf(projectId);
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = reactive({
      catalog: null,
      runs: [],
      loading: false,
      error: "",
      loaded: false,
    });
    buckets.set(key, bucket);
  }
  return bucket;
}

function attachEvents(): void {
  subscribers += 1;
  if (attached || typeof window === "undefined") return;
  attached = true;
  window.addEventListener("projector:workflows-changed", notifyListeners);
  window.addEventListener("projector:events-open", notifyListeners);
}

function detachEvents(): void {
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers === 0 && attached && typeof window !== "undefined") {
    attached = false;
    window.removeEventListener("projector:workflows-changed", notifyListeners);
    window.removeEventListener("projector:events-open", notifyListeners);
  }
}

export async function refreshWorkflowsBucket(projectId?: string): Promise<void> {
  const bucket = getBucket(projectId);
  bucket.loading = true;
  bucket.error = "";
  try {
    const [catalog, runs] = await Promise.all([
      fetchWorkflowCatalog(projectId),
      fetchWorkflowRuns({ projectId }),
    ]);
    bucket.catalog = catalog && Array.isArray(catalog.workflows) ? catalog : null;
    bucket.runs = Array.isArray(runs) ? runs : [];
    bucket.loaded = true;
  } catch (error) {
    bucket.error = error instanceof Error ? error.message : String(error);
  } finally {
    bucket.loading = false;
  }
}

export function workflowsAttentionCount(projectId?: string): number {
  const bucket = buckets.get(keyOf(projectId));
  if (!bucket) return 0;
  let count = 0;
  for (const run of bucket.runs) {
    if (run.status === "running" || run.status === "needs-user" || run.status === "queued") {
      count += 1;
    }
  }
  if (bucket.catalog?.projectTrust?.present && !bucket.catalog.projectTrust.trusted) {
    count += 1;
  }
  return count;
}

export function statusDotTone(
  status: WorkflowRunStatus,
): "success" | "danger" | "warning" | "muted" | "faint" {
  if (status === "done") return "success";
  if (status === "error") return "danger";
  if (status === "needs-user" || status === "paused") return "warning";
  if (status === "running" || status === "queued") return "muted";
  return "faint";
}

export function statusLabel(status: WorkflowRunStatus): string {
  switch (status) {
    case "queued":
      return "в очереди";
    case "running":
      return "выполняется";
    case "paused":
      return "на паузе";
    case "needs-user":
      return "ждёт ответа";
    case "done":
      return "готово";
    case "error":
      return "ошибка";
    case "stopped":
      return "остановлен";
  }
}

export function relativeProjectPath(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  const idx = filePath.indexOf(".projector/");
  return idx >= 0 ? filePath.slice(idx) : undefined;
}

export function useWorkflowsStore(projectId: () => string | undefined) {
  const bucket = computed(() => getBucket(projectId()));
  const refresh = () => refreshWorkflowsBucket(projectId());

  const onEvent = () => {
    void refresh();
  };

  attachEvents();
  listeners.add(onEvent);
  watch(projectId, () => void refresh(), { immediate: true });

  onBeforeUnmount(() => {
    listeners.delete(onEvent);
    detachEvents();
  });

  return {
    catalog: computed(() => bucket.value.catalog),
    runs: computed(() => bucket.value.runs),
    loading: computed(() => bucket.value.loading),
    error: computed(() => bucket.value.error),
    loaded: computed(() => bucket.value.loaded),
    refresh,
  };
}

export function useWorkflowRunLive(runId: Ref<string>) {
  const run = ref<WorkflowRun | null>(null);
  const loading = ref(false);
  const error = ref("");

  let version = 0;
  const refresh = async () => {
    const request = ++version;
    const id = runId.value;
    if (run.value?.id !== id) run.value = null;
    error.value = "";
    loading.value = false;
    if (!id) {
      run.value = null;
      return;
    }
    loading.value = !run.value;
    try {
      const next = await fetchWorkflowRun(id);
      if (request === version) run.value = next;
    } catch (cause) {
      if (request !== version) return;
      error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (request === version) loading.value = false;
    }
  };

  const onEvent = () => {
    void refresh();
  };

  attachEvents();
  listeners.add(onEvent);
  watch(runId, () => void refresh(), { immediate: true });

  onBeforeUnmount(() => {
    listeners.delete(onEvent);
    detachEvents();
  });

  return { run, loading, error, refresh };
}
