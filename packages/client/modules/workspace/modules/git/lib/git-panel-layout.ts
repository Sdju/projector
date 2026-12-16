import { computed, ref } from "vue";
import { workspaceProfile, workspaceCapabilities } from "../../../../workspace-api/index.ts";
import { z } from "zod";
import { useSessionSnapshot } from "../../../../../common/utilities/session-snapshot.ts";

/** Размеры и сохраняемое состояние зон панели Git: изменения, worktrees и история. */
export function useGitPanelLayout(props: { projectId: string }) {
  const gitProvider = workspaceProfile(props.projectId).providers.git;
  const writable = !!gitProvider?.write;
  const snapshots = workspaceCapabilities(props.projectId).snapshots;
  const historyOpen = ref(!writable);
  /** Высота истории, подогнанная перетаскиванием; без неё история занимает место по содержимому. */
  const historyHeight = ref<number>();
  const treesOpen = ref(false);
  const treesAvailable = ref(false);
  const treesHeight = ref<number>();
  const treeLayout = useSessionSnapshot(
    () => "projector:git-worktrees:v1:" + props.projectId,
    () => ({ open: treesOpen.value, height: treesHeight.value ?? null }),
    z.object({ open: z.boolean(), height: z.number().min(120).nullable() }),
  );
  const savedTrees = treeLayout.read();
  treesOpen.value = savedTrees?.open ?? false;
  treesHeight.value = savedTrees?.height ?? undefined;
  const historyStyle = computed(() =>
    !writable
      ? { flex: "1 1 0", maxHeight: "none" }
      : !historyOpen.value
        ? { flex: "0 0 auto" }
        : historyHeight.value
          ? { flex: `0 1 ${historyHeight.value}px` }
          : { flex: "0 1 auto", maxHeight: treesOpen.value ? "45%" : "calc(100% - 124px)" },
  );

  return {
    gitProvider,
    writable,
    snapshots,
    historyOpen,
    historyHeight,
    treesOpen,
    treesAvailable,
    treesHeight,
    historyStyle,
  };
}
