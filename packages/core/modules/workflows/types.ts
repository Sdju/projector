import type { JudgeVerdict } from "../agent-judge/index.ts";
import type { MessagePart } from "../agent-message/index.ts";
import type {
  WorkflowLaunchForm,
  WorkflowQuestionOption,
  WorkflowSlotId,
  WorkflowSlotSpec,
  WorkflowStepUsage,
  WorkflowThinkingLevel,
} from "@ai-projector/workflow-api";
import type { WorkflowInputSchema } from "./input-schema.ts";

export type WorkflowSource = "builtin" | "user" | "project";

export type WorkflowStepKind =
  | "step"
  | "llm"
  | "decision"
  | "agent"
  | "workflow"
  | "parallel"
  | "loop"
  | "ask"
  | "git"
  | "shell";

export type WorkflowStepStatus = "running" | "needs-user" | "done" | "error" | "skipped";

export type WorkflowRunStatus =
  | "queued"
  | "running"
  | "paused"
  | "needs-user"
  | "done"
  | "error"
  | "stopped";

export interface WorkflowStepExecutorOverride {
  role?: string;
  backend?: string;
  router?: string;
  provider?: string;
  model?: string;
  thinking?: WorkflowThinkingLevel;
}

export interface WorkflowStepAttempt {
  id: string;
  startedAt: number;
  endedAt?: number;
  status: WorkflowStepStatus;
  error?: string;
  jobId?: string;
  executor?: {
    role?: string;
    backend?: string;
    provider?: string;
    model?: string;
  };
  usage?: WorkflowStepUsage;
  retryOfAttemptId?: string;
}

export interface WorkflowDescriptor {
  id: string;
  title: string;
  description?: string;
  source: WorkflowSource;
  slot?: WorkflowSlotId;
  filePath?: string;
  trusted: boolean;
  revoked?: boolean;
  hash?: string;
  error?: string;
  forkable?: boolean;
  launchForm?: WorkflowLaunchForm;
  /** null means the workflow declares a parser without a serializable input schema. */
  inputSchema?: WorkflowInputSchema | null;
  savedInput?: Record<string, unknown>;
}

export interface WorkflowSlotBinding {
  slot: WorkflowSlotId;
  workflowId: string;
  override?: boolean;
}

export interface WorkflowCatalog {
  workflows: WorkflowDescriptor[];
  slots: WorkflowSlotSpec[];
  bindings: WorkflowSlotBinding[];
  projectTrust?: {
    present: boolean;
    trusted: boolean;
    revoked: boolean;
    hash?: string;
  };
}

export interface WorkflowStepRecord {
  id: string;
  label: string;
  kind: WorkflowStepKind;
  parentId?: string;
  branch?: string;
  dependsOn?: string[];
  status: WorkflowStepStatus;
  startedAt: number;
  endedAt?: number;
  input?: unknown;
  output?: unknown;
  error?: string;
  jobId?: string;
  agent?: {
    backend: string;
    role?: string;
    operation?: string;
    files: string[];
    sessionCost?: { amount: number; currency: string };
  };
  childRunId?: string;
  childWorkflowId?: string;
  cached?: boolean;
  usage?: WorkflowStepUsage;
  attempts?: WorkflowStepAttempt[];
  executorOverride?: WorkflowStepExecutorOverride;
}

export interface WorkflowPendingQuestion {
  stepId: string;
  prompt: string;
  placeholder?: string;
  defaultValue?: string;
  options?: WorkflowQuestionOption[];
  confirm?: boolean;
  judge?: JudgeVerdict;
  createdAt: number;
}

export interface WorkflowRun {
  canvas?: { id: string; blockId: string; exclusive?: boolean; templateId?: string };
  taskResolution?: "merge" | "discard";
  taskWorktree?: { id: string; branch: string };
  id: string;
  workflowId: string;
  workflowTitle: string;
  projectId?: string;
  cwd?: string;
  slot?: WorkflowSlotId;
  status: WorkflowRunStatus;
  pauseRequested?: boolean;
  rev: number;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  input?: unknown;
  /** Attached file/image chips collected from Canvas launch inputs and question answers. */
  parts?: MessagePart[];
  output?: unknown;
  error?: string;
  /** Failure to write the run history; shown while the in-memory run remains available. */
  saveError?: string;
  steps: WorkflowStepRecord[];
  pending?: WorkflowPendingQuestion;
  stepOverrides?: Record<string, WorkflowStepExecutorOverride>;
  resumedFromRunId?: string;
  resumedFromStepId?: string;
  parentRunId?: string;
  parentStepId?: string;
}

export interface WorkflowRunSummary {
  id: string;
  workflowId: string;
  workflowTitle: string;
  projectId?: string;
  slot?: WorkflowSlotId;
  status: WorkflowRunStatus;
  rev: number;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  stepCount: number;
  error?: string;
  saveError?: string;
  pending?: WorkflowPendingQuestion;
  parentRunId?: string;
  parentStepId?: string;
}

export interface StartWorkflowRequest {
  canvas?: { id: string; blockId: string; baseRevision: number; newTask?: boolean };
  workflowId: string;
  projectId?: string;
  input?: unknown;
  parts?: MessagePart[];
  useDefaults?: boolean;
  resumeFromRunId?: string;
  fromStepId?: string;
  stepOverrides?: Record<string, WorkflowStepExecutorOverride>;
  requestId?: string;
}

export interface AnswerWorkflowRequest {
  rev?: number;
  value: string;
  parts?: MessagePart[];
  requestId?: string;
}

export type WorkflowRunControlAction =
  | { action: "pause" | "resume" | "stop" }
  | {
      action: "retry";
      fromStepId?: string;
      stepOverrides?: Record<string, WorkflowStepExecutorOverride>;
    }
  | {
      action: "change-executor";
      stepId: string;
      executor: WorkflowStepExecutorOverride;
      retry?: boolean;
    };

export type WorkflowRunControlRequest = WorkflowRunControlAction & {
  rev?: number;
  requestId?: string;
  canvas?: { id: string; blockId: string };
};
