import type { WorkflowOptionSource } from "@ai-projector/workflow-api";

export interface WorkflowInputSchema {
  type?: string | string[];
  title?: string;
  "x-projector-control"?: "textarea";
  "x-projector-options"?: WorkflowOptionSource;
  description?: string;
  default?: unknown;
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, WorkflowInputSchema | boolean>;
  required?: string[];
  items?: WorkflowInputSchema | boolean;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  [keyword: string]: unknown;
}
