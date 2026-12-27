import type { WorkflowCanvas } from "./canvas.ts";
import type { WorkflowMessagePart } from "./message.ts";
import type {
  DecisionAnswerFor,
  DecisionImageInput,
  DecisionQuestions,
  DecisionState,
} from "./decisions.ts";
import type { WorkflowLaunchForm } from "./launch-form.ts";

export type WorkflowSlotId = "git.commitMessage" | "review.diff" | "agent.judge" | "pr.description";

export type WorkflowThinkingLevel = "off" | "on" | "minimal" | "low" | "medium" | "high" | "max";

export interface WorkflowSlotSpec {
  id: WorkflowSlotId;
  title: string;
  description: string;
  builtinWorkflowId?: string;
}

export interface WorkflowStepUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  provider?: string;
  model?: string;
  thinking?: string;
}

export interface WorkflowQuestionOption {
  id: string;
  label: string;
  description?: string;
}

export interface WorkflowStepOptions {
  label?: string;
  input?: unknown;
  retries?: number;
  timeoutMs?: number;
  /** Explicit upstream step IDs for DAG visualization and dependency tracking. */
  after?: string[];
}

export interface WorkflowLlmOptions {
  id?: string;
  label?: string;
  role?: string;
  provider?: string;
  model?: string;
  thinking?: WorkflowThinkingLevel;
  thinkingBudget?: number;
  selection?: Record<string, string>;
  system?: string;
  prompt: string;
  /** Optional attached files/images; image attachments from Canvas inputs are matched automatically. */
  parts?: WorkflowMessagePart[];
  maxOutputTokens?: number;
  temperature?: number;
  /** Prefer the active provider's default chat model when no role selection is set. */
  preferDefaultModel?: boolean;
  after?: string[];
}

export interface WorkflowLlmResult {
  text: string;
  provider: string;
  model: string;
  thinking?: string;
  usage?: WorkflowStepUsage;
}

export interface WorkflowDecideOptions<Q extends DecisionQuestions = DecisionQuestions> {
  id?: string;
  label?: string;
  /** Optional role whose provider/model selection is used. */
  role?: string;
  /** Provider ID (or `providerId:model`). Defaults to an enabled decision-capable provider. */
  provider?: string;
  /** Decision model ID (e.g. `typesafe/jev-latest`, `cloudflare/clef`). */
  model?: string;
  selection?: Record<string, string>;
  /** Evidence evaluated by every question in this call. */
  state: DecisionState;
  /** Optional images evaluated alongside `state`. */
  images?: readonly DecisionImageInput[];
  /** Named typed questions evaluated independently against `state`. */
  questions: Q;
  /** Reject fallback to a chat model when no native decision model is available. */
  requireNative?: boolean;
  /** Reuse cached answers for identical `(model, state, question)` pairs (default true). */
  cache?: boolean;
  timeoutMs?: number;
  after?: string[];
}

export interface WorkflowDecideResult<Q extends DecisionQuestions = DecisionQuestions> {
  answers: { [K in keyof Q]: DecisionAnswerFor<Q[K]> };
  provider: string;
  model: string;
  /** `true` for native decision models (Jev/Clef/etc.), `false` for chat-model fallback. */
  native: boolean;
  cachedQuestions: number;
  usage?: WorkflowStepUsage;
}

export type WorkflowAgentFailureClass =
  | "usage_limit"
  | "provider_error"
  | "transport_error"
  | "permission_error"
  | "validation_error"
  | "unknown";

export interface WorkflowAgentFailure {
  class: WorkflowAgentFailureClass;
  message: string;
  code?: string;
  retryable?: boolean | null;
  resetAt?: number;
}

export interface WorkflowAgentQuestionItem {
  id: string;
  question: string;
  header?: string;
  options: { id: string; label: string; description?: string }[];
  multiple: boolean;
  custom?: boolean;
  optional?: boolean;
}

export interface WorkflowAgentQuestionRequest {
  id: string;
  title: string;
  questions: WorkflowAgentQuestionItem[];
  custom?: boolean;
}

export type WorkflowAgentQuestionAnswer =
  | string
  | { answers: Record<string, string[]> | null }
  | null
  | undefined;

export interface WorkflowAgentPermissionRequest {
  id: string;
  title: string;
  tool?: string;
  detail?: string;
  persistent?: boolean;
  judge?: unknown;
}

export type WorkflowAgentPermissionDecision =
  | boolean
  | { allow: boolean; always?: boolean }
  | undefined;

export interface WorkflowAgentRetryOptions {
  /** Total attempts including the initial run (1..10). */
  attempts: number;
  /** Delay before retry in ms when no resetAt is provided (default 500). */
  delayMs?: number;
  /** Maximum delay to wait for failure.resetAt in ms (default 30_000). */
  maxDelayMs?: number;
  /** Only retry when failure.class matches one of these values. */
  on?: WorkflowAgentFailureClass[];
  /** Skip retrying failures explicitly marked retryable: false (default true). */
  retryableOnly?: boolean;
}

export interface WorkflowAgentOptions {
  id?: string;
  label?: string;
  backend?: string;
  /** Reusable router id that selects the execution backend and model for this task. */
  router?: string;
  role?: string;
  /** Unique global chat role name. An explicit role ID takes precedence. */
  roleName?: string;
  task: string;
  /** Optional attached files/images; attachments from Canvas inputs are matched automatically. */
  parts?: WorkflowMessagePart[];
  /** Continue a finished agent job by sending `task` as the next message in the same session and worktree. */
  continueJobId?: string;
  /** Resume a native agent session in a new job. */
  sessionId?: string;
  isolate?: boolean;
  provider?: string;
  model?: string;
  thinking?: WorkflowThinkingLevel;
  thinkingBudget?: number;
  selection?: Record<string, string>;
  mode?: string;
  unattended?: boolean;
  /** Handle agent ask-user questions automatically or escalate to the user by returning undefined. */
  onQuestion?:
    | "user"
    | "skip"
    | ((
        request: WorkflowAgentQuestionRequest,
      ) => Promise<WorkflowAgentQuestionAnswer> | WorkflowAgentQuestionAnswer);
  /** Handle agent tool permission requests automatically or escalate to the user by returning undefined. */
  onPermission?:
    | "user"
    | "allow"
    | "deny"
    | ((
        request: WorkflowAgentPermissionRequest,
      ) => Promise<WorkflowAgentPermissionDecision> | WorkflowAgentPermissionDecision);
  /** Return error/failure in the result instead of throwing WorkflowAgentError. */
  allowFailure?: boolean;
  /** Automatic retry policy for failed agent runs. */
  retry?: number | WorkflowAgentRetryOptions;
  after?: string[];
}

export interface WorkflowAgentResult {
  jobId: string;
  sessionId?: string;
  continued?: boolean;
  status: string;
  result: string;
  files: string[];
  diff?: string;
  stat?: string;
  worktree?: { id: string; branch: string };
  error?: string;
  failure?: WorkflowAgentFailure;
  attempts?: number;
}

export interface WorkflowAskOptions {
  id?: string;
  label?: string;
  prompt: string;
  placeholder?: string;
  defaultValue?: string;
  options?: WorkflowQuestionOption[];
  confirm?: boolean;
  after?: string[];
}

export interface WorkflowGitCommitEntry {
  hash: string;
  subject: string;
  author?: string;
  date?: string;
}

export interface WorkflowGitStatusEntry {
  path: string;
  index: string;
  worktree: string;
}

export interface WorkflowGitApi {
  available(): Promise<boolean>;
  branch(): Promise<string | undefined>;
  status(): Promise<WorkflowGitStatusEntry[]>;
  log(options?: { limit?: number; format?: string }): Promise<WorkflowGitCommitEntry[]>;
  diff(options?: { staged?: boolean; stat?: boolean; maxChars?: number }): Promise<string>;
  run(args: string[], options?: { timeoutMs?: number }): Promise<string>;
}

export interface WorkflowFsApi {
  read(relativePath: string): Promise<string>;
  write(relativePath: string, content: string): Promise<void>;
  exists(relativePath: string): Promise<boolean>;
  list(relativePath?: string): Promise<string[]>;
}

export interface WorkflowShellResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface WorkflowShellOptions {
  id?: string;
  label?: string;
  cwd?: string;
  timeoutMs?: number;
  allowFailure?: boolean;
  after?: string[];
}

export interface WorkflowCallOptions {
  id?: string;
  label?: string;
  projectId?: string;
  cwd?: string;
  timeoutMs?: number;
  after?: string[];
}

export interface WorkflowDagNode<TDeps = Record<string, unknown>, TOutput = unknown> {
  label?: string;
  after?: readonly string[];
  input?: unknown;
  retries?: number;
  timeoutMs?: number;
  run(deps: TDeps, ctx: WorkflowContext): Promise<TOutput> | TOutput;
}

export interface WorkflowDagOptions {
  after?: string[];
}

export interface WorkflowLoopStepResult<TState = unknown, TValue = TState> {
  done?: boolean;
  value?: TValue;
  next?: TState;
}

export interface WorkflowLoopOptions<TState = unknown, TValue = TState> {
  id?: string;
  label?: string;
  maxIterations: number;
  initial: TState;
  after?: string[];
  run(
    state: TState,
    ctx: WorkflowContext,
    iteration: number,
  ): Promise<WorkflowLoopStepResult<TState, TValue>> | WorkflowLoopStepResult<TState, TValue>;
}

export interface WorkflowLoopResult<TValue = unknown> {
  value: TValue;
  iterations: number;
  exhausted: boolean;
}

export interface WorkflowContext {
  readonly canvas?: WorkflowCanvas;
  readonly runId: string;
  readonly workflowId: string;
  readonly projectId?: string;
  readonly cwd?: string;
  readonly signal: AbortSignal;

  step<T>(id: string, fn: () => Promise<T> | T, options?: WorkflowStepOptions): Promise<T>;
  llm(options: WorkflowLlmOptions): Promise<WorkflowLlmResult>;
  decide<Q extends DecisionQuestions>(
    options: WorkflowDecideOptions<Q>,
  ): Promise<WorkflowDecideResult<Q>>;
  agent(options: WorkflowAgentOptions): Promise<WorkflowAgentResult>;
  parallel<T extends Record<string, (ctx: WorkflowContext) => unknown>>(
    branches: T,
    options?: { id?: string; label?: string; after?: string[] },
  ): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }>;
  dag<TNodes extends Record<string, WorkflowDagNode<Record<string, any>, unknown>>>(
    nodes: TNodes,
    options?: WorkflowDagOptions,
  ): Promise<{ [K in keyof TNodes]: Awaited<ReturnType<TNodes[K]["run"]>> }>;
  loop<TState = unknown, TValue = TState>(
    options: WorkflowLoopOptions<TState, TValue>,
  ): Promise<WorkflowLoopResult<TValue>>;
  ask(options: WorkflowAskOptions): Promise<string>;
  confirm(prompt: string, options?: { id?: string; label?: string }): Promise<boolean>;
  shell(
    command: string,
    args?: string[],
    options?: WorkflowShellOptions,
  ): Promise<WorkflowShellResult>;
  workflow<TOutput = unknown>(
    workflowId: string,
    input?: unknown,
    options?: WorkflowCallOptions,
  ): Promise<TOutput>;
  slot<TOutput = unknown>(
    slot: WorkflowSlotId,
    input?: unknown,
    options?: WorkflowCallOptions,
  ): Promise<TOutput>;

  readonly git: WorkflowGitApi;
  readonly fs: WorkflowFsApi;
}

export interface WorkflowSchema<T> {
  parse(value: unknown): T;
}

export interface WorkflowDefinition<TInput = unknown, TOutput = unknown> {
  /** Require Canvas answers and share a single isolated worktree across agent steps. */
  canvasTask?: boolean;
  id: string;
  title: string;
  description?: string;
  slot?: WorkflowSlotId;
  input?: WorkflowSchema<TInput>;
  launchForm?: WorkflowLaunchForm;
  output?: WorkflowSchema<TOutput>;
  run(ctx: WorkflowContext, input: TInput): Promise<TOutput> | TOutput;
}
