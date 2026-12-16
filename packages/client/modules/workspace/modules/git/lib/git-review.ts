import { computed, inject } from "vue";

/** Review of the working copy; absent when the workspace did not start one. */
export interface GitReviewHost {
  comments: { value: readonly { path: string; staged?: boolean }[] };
  sentAt: { value?: number };
  agentRunning?: { value: boolean };
  open: () => void;
  sendToChat: () => Promise<unknown>;
  startAgentReview?: () => Promise<unknown>;
}

export function formatReviewComments(count: number): string {
  const mod100 = count % 100;
  const mod10 = mod100 % 10;
  if (mod100 > 10 && mod100 < 20) return `${count} замечаний`;
  if (mod10 === 1) return `${count} замечание`;
  if (mod10 >= 2 && mod10 <= 4) return `${count} замечания`;
  return `${count} замечаний`;
}

/** Связка панели Git с обзором изменений: счётчики, запуск агента и переходы к замечаниям. */
export function useGitReview() {
  const review = inject<GitReviewHost | undefined>(Symbol.for("projector.review"), undefined);
  const reviewCount = computed(() => review?.comments.value.length ?? 0);
  const reviewAgentRunning = computed(() => review?.agentRunning?.value === true);
  const reviewLabel = computed(() => formatReviewComments(reviewCount.value));

  function runAgentReview() {
    if (!review) return;
    review.open();
    void review.startAgentReview?.().catch(() => {});
  }

  function commentCount(path: string, staged: boolean) {
    const list = review?.comments.value;
    if (!list?.length) return 0;
    let count = 0;
    for (const item of list) {
      if (item.path !== path) continue;
      if (staged ? item.staged === true : item.staged !== true) count++;
    }
    return count;
  }

  return { review, reviewCount, reviewAgentRunning, reviewLabel, runAgentReview, commentCount };
}
