import { getCurrentScope, onScopeDispose, ref } from "vue";
import type { GitOverview } from "@ai-projector/core/modules/workspace/index.ts";
import {
  initializeWorkspaceGit,
  mutateWorkspaceGit,
  workspaceRequest,
} from "../../../../workspace-api/index.ts";

const emptyOverview = (): GitOverview => ({ available: false, branch: "", changes: [] });

/** Состояние Git проекта: поздний ответ устаревшего запроса не перезаписывает свежий. */
export function useGitOverview(projectId: () => string) {
  const git = ref<GitOverview>(emptyOverview());
  const error = ref("");
  const loading = ref(false);
  /** Растёт при каждой перезагрузке: редакторы обновляют по нему маркеры изменённых строк. */
  const gutterRevision = ref(0);
  let generation = 0;
  async function load() {
    const current = ++generation;
    gutterRevision.value++;
    loading.value = true;
    error.value = "";
    try {
      const data = await workspaceRequest(projectId(), "git");
      if (current === generation) git.value = data;
    } catch (err) {
      if (current === generation) error.value = err instanceof Error ? err.message : "Ошибка Git";
    } finally {
      if (current === generation) loading.value = false;
    }
  }
  async function mutate(action: string, paths: string | string[]) {
    ++generation;
    loading.value = false;
    git.value = await mutateWorkspaceGit(projectId(), action, paths);
    error.value = "";
  }
  async function initialize() {
    apply(await initializeWorkspaceGit(projectId()));
  }
  /** Применяет уже полученный снимок Git и уведомляет ветки, историю и редакторы. */
  function apply(next: GitOverview) {
    ++generation;
    loading.value = false;
    git.value = next;
    error.value = "";
    gutterRevision.value++;
  }
  /** Сбрасывает обзор при смене проекта и отменяет запросы прежнего. */
  function reset() {
    ++generation;
    git.value = emptyOverview();
  }
  function cancel() {
    ++generation;
  }
  if (getCurrentScope()) onScopeDispose(cancel);
  return { git, error, loading, gutterRevision, load, mutate, initialize, apply, reset, cancel };
}
export type GitOverviewState = ReturnType<typeof useGitOverview>;
