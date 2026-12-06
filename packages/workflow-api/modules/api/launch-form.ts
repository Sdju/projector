export type WorkflowLaunchField = {
  name: string;
  label: string;
} & (
  | { type: "checks"; options: string[]; initial: string[] }
  | { type: "select" | "segmented"; options: string[]; initial: string }
  | { type: "textarea"; initial: string; placeholder?: string }
  | { type: "number"; initial: number; min?: number; max?: number; step?: number }
);

export interface WorkflowLaunchForm {
  submitLabel: string;
  fields: WorkflowLaunchField[];
}
