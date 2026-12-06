import {
  WorkflowDetailTab,
  WorkflowRunTab,
  WorkflowSlotsTab,
  WorkflowsPanel,
} from "../../workflows/index.ts";
import type { TabViews } from "./tab-views.ts";

export function workflowTabViews(): TabViews {
  return {
    workflows: {
      component: WorkflowsPanel,
      keepAlive: true,
      props: (_tab, host) => ({
        projectId: host.projectId,
        onOpenWorkflow: (workflowId: string, title: string) =>
          host.run("ide.workflow.open", { workflowId, title }),
        onOpenFile: (path: string) => host.openFile(path),
        onOpenJob: (jobId: string) => host.openTab("agent-job", { job: jobId }, { preview: false }),
      }),
    },
    workflow: {
      component: WorkflowDetailTab,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        workflowId: typeof tab.params?.workflowId === "string" ? tab.params.workflowId : "",
        onOpenRun: (runId: string, title?: string) =>
          host.openTab("workflow-run", { runId, ...(title ? { title } : {}) }, { preview: false }),
        onOpenFile: (path: string) => host.openFile(path),
        onOpenSlots: () => host.openTab("workflow-slots", undefined, { preview: false }),
        onTitle: (title: string) => {
          tab.path = title;
          tab.params = { ...tab.params, title };
        },
      }),
    },
    "workflow-run": {
      component: WorkflowRunTab,
      keepAlive: true,
      props: (tab, host) => ({
        projectId: host.projectId,
        runId: typeof tab.params?.runId === "string" ? tab.params.runId : "",
        onOpenWorkflow: (workflowId: string, title?: string) =>
          host.openTab("workflow", { workflowId, ...(title ? { title } : {}) }, { preview: false }),
        onOpenRun: (runId: string, title?: string) =>
          host.openTab("workflow-run", { runId, ...(title ? { title } : {}) }, { preview: false }),
        onOpenJob: (jobId: string) => host.openTab("agent-job", { job: jobId }, { preview: false }),
        onTitle: (title: string) => {
          tab.path = title;
          tab.params = { ...tab.params, title };
        },
      }),
    },
    "workflow-slots": {
      component: WorkflowSlotsTab,
      keepAlive: true,
      props: (_tab, host) => ({
        projectId: host.projectId,
        onOpenWorkflow: (workflowId: string, title?: string) =>
          host.openTab("workflow", { workflowId, ...(title ? { title } : {}) }, { preview: false }),
        onOpenFile: (path: string) => host.openFile(path),
      }),
    },
  };
}
