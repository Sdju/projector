import type {
  WorkflowCatalog,
  WorkflowSlotId,
} from "@ai-projector/core/modules/workflows/index.ts";

export function workflowSlotBinding(catalog: WorkflowCatalog | null, slot: WorkflowSlotId): string {
  const entry = catalog?.bindings.find((item) => item.slot === slot);
  return entry?.override ? entry.workflowId : "";
}

export function formatWorkflowJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
