import type { ComputedRef } from "vue";
import { useWorkspaceCore, type WorkspaceProps } from "./workspace-core.ts";
import { useWorkspaceWiring } from "./workspace-wiring.ts";

/** Состояние рабочего места, команды и связка вкладок проекта. */
export function useProjectWorkspace(
  props: WorkspaceProps,
  workspaceElement: ComputedRef<HTMLElement | undefined>,
) {
  const core = useWorkspaceCore(props, workspaceElement);
  const wiring = useWorkspaceWiring(props, core);
  return { ...core, ...wiring };
}

export type { WorkspaceProps };
