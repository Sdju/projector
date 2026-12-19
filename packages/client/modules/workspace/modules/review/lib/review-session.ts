import {
  computed,
  onBeforeUnmount,
  provide,
  ref,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from "vue";
import {
  isWorkflowRunFinished,
  type WorkflowRun,
} from "@ai-projector/core/modules/workflows/index.ts";
import type { ReviewDiffComment } from "@ai-projector/core/modules/workspace/index.ts";
import { createAgentReviewTracker, type AgentReviewStartOptions } from "./review-agent.ts";
import {
  commentId,
  isReviewCommentStatus,
  loadReviewStorage,
  normalizeReviewRange,
  persistReviewStorage,
  type ReviewComment,
  type ReviewCommentStatus,
  type ReviewRange,
} from "./review-storage.ts";

export type { AgentReviewStartOptions } from "./review-agent.ts";
export {
  isReviewCommentStatus,
  type ReviewComment,
  type ReviewCommentStatus,
  type ReviewRange,
} from "./review-storage.ts";

/** The last background job started for a batch of review remarks. */
export interface ReviewJobLink {
  id: string;
  /** Executor and remark text the job was started with, for duplicate protection. */
  key: string;
  executor: string;
  createdAt: number;
}

export interface ReviewSession {
  comments: Ref<ReviewComment[]>;
  /** Files marked as viewed in this review, keyed by path -> last-seen signature. */
  viewed: Ref<Record<string, string>>;
  /** Lines the inline composer is writing about; absent when it is closed. */
  composing: Ref<ReviewRange | undefined>;
  /** Remark id currently being edited inline; absent when none is open. */
  editing: Ref<string | undefined>;
  /** Timestamp of the last send to chat; cleared when remarks change. */
  sentAt: Ref<number | undefined>;
  /** Last background job launched from this review, if any. */
  job: Ref<ReviewJobLink | undefined>;
  /** True while a background job launch request is in flight. */
  jobStarting: Ref<boolean>;
  /** Error of the last background job launch; remarks stay intact for a retry. */
  jobError: Ref<string>;
  /** True while the executor picker dialog is open. */
  jobDialogOpen: Ref<boolean>;
  /** Active or last workflow run triggered from the review slot. */
  agentRun: Ref<WorkflowRun | null>;
  /** Summary returned by the last completed agent review workflow. */
  agentSummary: Ref<string>;
  /** Error message from the last failed or rejected agent review attempt. */
  agentError: Ref<string>;
  /** True while an agent review workflow is queued, running or waiting for user input. */
  agentRunning: ComputedRef<boolean>;
  add(input: ReviewRange & { text: string }): ReviewComment;
  importComments(
    items: readonly ReviewDiffComment[],
    options?: { replace?: boolean },
  ): ReviewComment[];
  update(id: string, text: string): ReviewComment;
  setStatus(id: string, status: ReviewCommentStatus): ReviewComment;
  remove(id: string): void;
  clear(): number;
  comment(id: string): ReviewComment | undefined;
  commentsFor(path: string, staged?: boolean): ReviewComment[];
  isViewed(path: string, signature?: string): boolean;
  setViewed(path: string, viewed: boolean, signature?: string): boolean;
  begin(range: ReviewRange): void;
  edit(id?: string): void;
  finish(text: string): ReviewComment;
  cancel(): void;
  markSent(): void;
  /** Opens or focuses the review tab. */
  open(): void;
  /** Sends all remarks to the agent chat composer. */
  sendToChat(): Promise<unknown>;
  /** Shows the explicit background job executor picker. */
  openJobDialog(): void;
  /** Hides the executor picker. */
  closeJobDialog(): void;
  /** Opens the tab of a background job started from this review. */
  openJob(jobId: string): void;
  /** Runs the `review.diff` workflow slot and imports its comments when done. */
  startAgentReview(options?: AgentReviewStartOptions): Promise<WorkflowRun | undefined>;
  /** Stops the currently running agent review workflow. */
  stopAgentReview(): Promise<WorkflowRun | undefined>;
  /** Opens the active/last workflow run tab, or the workflow slots tab if none ran yet. */
  openWorkflowRun(): void;
  /** Opens the IDE workflow slots configuration tab. */
  openWorkflowSlots(): void;
}

export const reviewSessionKey: InjectionKey<ReviewSession> = Symbol.for("projector.review");

/** Staged diff remarks belong only to staged diffs; working-file and working-diff share the working side. */
export function matchesReviewSide(item: { staged?: boolean }, staged?: boolean): boolean {
  return staged === true ? item.staged === true : item.staged !== true;
}

/** In-memory review: tests and the workspace composable share this. */
export function createReviewSession(
  initial: { comments?: ReviewComment[]; viewed?: Record<string, string> } = {},
  options: {
    openTab?: () => void;
    sendToChat?: () => Promise<unknown>;
    openJob?: (jobId: string) => void;
    startAgentReview?: (options?: AgentReviewStartOptions) => Promise<WorkflowRun | undefined>;
    stopAgentReview?: () => Promise<WorkflowRun | undefined>;
    openWorkflowRun?: (runId: string, title?: string) => void;
    openWorkflowSlots?: () => void;
  } = {},
): ReviewSession {
  const comments = ref(initial.comments ?? []);
  const viewed = ref<Record<string, string>>(initial.viewed ?? {});
  const composing = ref<ReviewRange>();
  const editing = ref<string>();
  const sentAt = ref<number>();
  const job = ref<ReviewJobLink>();
  const jobStarting = ref(false);
  const jobError = ref("");
  const jobDialogOpen = ref(false);
  const agentRun = ref<WorkflowRun | null>(null);
  const agentSummary = ref("");
  const agentError = ref("");
  const agentRunning = computed(() =>
    Boolean(agentRun.value && !isWorkflowRunFinished(agentRun.value.status)),
  );

  function add(input: ReviewRange & { text: string }) {
    const range = normalizeReviewRange(input);
    const text = input.text.trim();
    if (!text) throw new Error("Напишите замечание");
    const comment: ReviewComment = { ...range, id: commentId(), text, createdAt: Date.now() };
    comments.value = [...comments.value, comment];
    sentAt.value = undefined;
    jobError.value = "";
    return comment;
  }

  function importComments(
    items: readonly ReviewDiffComment[],
    importOptions: { replace?: boolean } = {},
  ) {
    const base = importOptions.replace ? [] : comments.value;
    const existingKeys = new Set(
      base.map(
        (item) =>
          `${item.path}:${item.from}:${item.to}:${item.staged === true ? 1 : 0}:${item.text}`,
      ),
    );
    const added: ReviewComment[] = [];
    const now = Date.now();
    for (const raw of items) {
      let range: ReviewRange;
      try {
        range = normalizeReviewRange(raw);
      } catch {
        continue;
      }
      const text = raw.text.trim();
      if (!text) continue;
      const key = `${range.path}:${range.from}:${range.to}:${range.staged === true ? 1 : 0}:${text}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      added.push({ ...range, id: commentId(), text, createdAt: now + added.length });
    }
    if (importOptions.replace) {
      comments.value = added;
      composing.value = undefined;
      editing.value = undefined;
      sentAt.value = undefined;
      jobError.value = "";
    } else if (added.length) {
      comments.value = [...base, ...added];
      sentAt.value = undefined;
      jobError.value = "";
    }
    return added;
  }

  function update(id: string, rawText: string) {
    const text = rawText.trim();
    if (!text) throw new Error("Напишите замечание");
    let updated: ReviewComment | undefined;
    const next = comments.value.map((item) => {
      if (item.id !== id) return item;
      updated = { ...item, text };
      return updated;
    });
    if (!updated) throw new Error("Замечание не найдено");
    comments.value = next;
    if (editing.value === id) editing.value = undefined;
    sentAt.value = undefined;
    jobError.value = "";
    return updated;
  }

  function setStatus(id: string, status: ReviewCommentStatus) {
    if (!isReviewCommentStatus(status)) throw new Error("Неизвестный статус замечания");
    let updated: ReviewComment | undefined;
    const next = comments.value.map((item) => {
      if (item.id !== id) return item;
      const copy: ReviewComment = { ...item };
      if (status === "open") delete copy.status;
      else copy.status = status;
      updated = copy;
      return copy;
    });
    if (!updated) throw new Error("Замечание не найдено");
    comments.value = next;
    return updated;
  }

  function isViewed(path: string, signature?: string): boolean {
    const stored = viewed.value[path];
    if (stored === undefined) return false;
    if (signature !== undefined && stored !== signature) return false;
    return true;
  }

  function setViewed(path: string, mark: boolean, signature = "1"): boolean {
    if (!path.trim()) throw new Error("Укажите путь файла");
    const next = { ...viewed.value };
    if (mark) next[path] = signature;
    else delete next[path];
    viewed.value = next;
    return mark;
  }

  return {
    comments,
    viewed,
    composing,
    editing,
    sentAt,
    job,
    jobStarting,
    jobError,
    jobDialogOpen,
    agentRun,
    agentSummary,
    agentError,
    agentRunning,
    add,
    importComments,
    update,
    setStatus,
    remove(id) {
      const next = comments.value.filter((item) => item.id !== id);
      if (next.length === comments.value.length) throw new Error("Замечание не найдено");
      comments.value = next;
      if (editing.value === id) editing.value = undefined;
      if (!next.length) sentAt.value = undefined;
      jobError.value = "";
    },
    clear() {
      const count = comments.value.length;
      comments.value = [];
      viewed.value = {};
      composing.value = undefined;
      editing.value = undefined;
      sentAt.value = undefined;
      job.value = undefined;
      jobStarting.value = false;
      jobError.value = "";
      jobDialogOpen.value = false;
      agentSummary.value = "";
      agentError.value = "";
      return count;
    },
    comment(id) {
      return comments.value.find((item) => item.id === id);
    },
    commentsFor(path, staged) {
      return comments.value.filter((item) => item.path === path && matchesReviewSide(item, staged));
    },
    isViewed,
    setViewed,
    begin(range) {
      editing.value = undefined;
      composing.value = normalizeReviewRange(range);
    },
    edit(id) {
      if (id !== undefined && !comments.value.some((item) => item.id === id)) {
        throw new Error("Замечание не найдено");
      }
      composing.value = undefined;
      editing.value = id;
    },
    finish(text) {
      const range = composing.value;
      if (!range) throw new Error("Нет незавершённого замечания");
      const comment = add({ ...range, text });
      composing.value = undefined;
      return comment;
    },
    cancel() {
      composing.value = undefined;
      editing.value = undefined;
    },
    markSent() {
      sentAt.value = Date.now();
    },
    open: () => options.openTab?.(),
    sendToChat: () => options.sendToChat?.() ?? Promise.resolve(),
    openJobDialog() {
      jobError.value = "";
      jobDialogOpen.value = true;
    },
    closeJobDialog() {
      jobDialogOpen.value = false;
    },
    openJob(jobId: string) {
      options.openJob?.(jobId);
    },
    startAgentReview: (startOptions) =>
      options.startAgentReview?.(startOptions) ?? Promise.resolve(undefined),
    stopAgentReview: () => options.stopAgentReview?.() ?? Promise.resolve(undefined),
    openWorkflowRun() {
      const current = agentRun.value;
      if (current) {
        options.openWorkflowRun?.(current.id, current.workflowTitle);
      } else {
        options.openWorkflowSlots?.();
      }
    },
    openWorkflowSlots: () => options.openWorkflowSlots?.(),
  };
}

/** Creates the review of one workspace: remarks live in this tab until they go to chat. */
export function useReviewSession(
  projectId: () => string,
  options: {
    openTab: () => void;
    sendToChat?: () => Promise<unknown>;
    openJob?: (jobId: string) => void;
    openWorkflowRun?: (runId: string, title?: string) => void;
    openWorkflowSlots?: () => void;
  },
): ReviewSession {
  const tracker = createAgentReviewTracker(projectId, () => session);
  const session = createReviewSession(loadReviewStorage(projectId()), {
    ...options,
    startAgentReview: (startOptions) => tracker.start(startOptions),
    stopAgentReview: () => tracker.stop(),
  });
  const stopWatch = watch(
    [session.comments, session.viewed],
    () => persistReviewStorage(projectId(), session.comments.value, session.viewed.value),
    { deep: true },
  );
  onBeforeUnmount(() => {
    stopWatch();
    tracker.dispose();
  });
  provide(reviewSessionKey, session);
  return session;
}
