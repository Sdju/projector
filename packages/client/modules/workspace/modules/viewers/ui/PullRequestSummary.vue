<script setup lang="ts">
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiMessage from "../../../../../common/ui/UiMessage.vue";
import UiStatusDot from "../../../../../common/ui/UiStatusDot.vue";
import type {
  PullRequestApprovals,
  PullRequestDetail,
} from "@ai-projector/core/modules/workspace/index.ts";
import { mergeStatusLabel, mergeStatusTone } from "@ai-projector/core/modules/workspace/index.ts";
import PullRequestPipeline from "./PullRequestPipeline.vue";

defineProps<{
  projectId: string;
  host: string;
  detail: PullRequestDetail | undefined;
  pipeline: PullRequestDetail["pipeline"];
  mergeStatus: string;
  showMergeStatus: boolean;
  approveHost: "review" | "merge" | "pipeline" | "bar" | null;
  approveLabel: string;
  approveCommand: string;
  approving: boolean;
  canApprove: boolean;
  hasReviewerLine: boolean;
  reviewers: Array<{ author: { login: string }; approved: boolean }>;
  approvals: PullRequestApprovals | undefined;
  actionError: string;
}>();
const emit = defineEmits<{
  openPipeline: [pipeline: { id: number; title?: string }];
  openJob: [job: { id: number; title: string }];
  approve: [approve: boolean];
}>();
</script>

<template>
  <p v-if="showMergeStatus" class="merge-status" :class="mergeStatusTone(mergeStatus)">
    <UiStatusDot :tone="mergeStatusTone(mergeStatus)" shrink />
    <span>{{ mergeStatusLabel(mergeStatus) }}</span>
    <span v-if="detail?.hasConflicts" class="conflict">конфликты</span>
    <span v-else-if="detail?.blockingDiscussionsResolved === false" class="conflict"
      >обсуждения не решены</span
    >
    <span v-if="approveHost === 'merge'" class="row-actions">
      <UiButton
        size="sm"
        :data-command="approveCommand"
        :busy="approving"
        @click="emit('approve', canApprove)"
      >
        {{ approveLabel }}
      </UiButton>
    </span>
  </p>
  <PullRequestPipeline
    v-if="pipeline"
    :project-id="projectId"
    :pipeline="pipeline"
    :host="host"
    @open-pipeline="emit('openPipeline', $event)"
    @open-job="emit('openJob', $event)"
  >
    <template v-if="approveHost === 'pipeline'" #actions>
      <UiButton
        size="sm"
        :data-command="approveCommand"
        :busy="approving"
        @click="emit('approve', canApprove)"
      >
        {{ approveLabel }}
      </UiButton>
    </template>
  </PullRequestPipeline>
  <div v-if="hasReviewerLine" class="review-line">
    <span v-if="reviewers.length" class="approvals">Ревьюеры</span>
    <span v-for="reviewer in reviewers" :key="reviewer.author.login" class="reviewer">
      <span :class="{ approved: reviewer.approved }">{{ reviewer.author.login }}</span>
      <span class="reviewer-mark" :class="{ approved: reviewer.approved }">{{
        reviewer.approved ? "✓" : "○"
      }}</span>
    </span>
    <span v-if="approvals && approvals.required > 0" class="approval-quota">
      Одобрений: {{ approvals.approvedBy.length }} из {{ approvals.required }}
    </span>
    <span v-if="approveHost === 'review'" class="row-actions">
      <UiButton
        size="sm"
        :data-command="approveCommand"
        :busy="approving"
        @click="emit('approve', canApprove)"
      >
        {{ approveLabel }}
      </UiButton>
    </span>
  </div>
  <div v-if="approveHost === 'bar'" class="row-actions bar">
    <UiButton
      size="sm"
      :data-command="approveCommand"
      :busy="approving"
      @click="emit('approve', canApprove)"
    >
      {{ approveLabel }}
    </UiButton>
  </div>
  <UiMessage v-if="actionError" tone="danger" role="alert" class="action-error">
    {{ actionError }}
  </UiMessage>
</template>

<style scoped>
.merge-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: var(--sp-2) 0 0;
  padding: var(--sp-1) var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.merge-status.success {
  color: var(--run);
}
.merge-status.warning {
  color: var(--warn);
}
.merge-status.danger {
  color: var(--err);
}
.conflict {
  color: var(--err);
}
.review-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: var(--sp-2) 0 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  margin-left: auto;
}
.row-actions.bar {
  margin-top: var(--sp-2);
  justify-content: flex-end;
}
.approval-quota {
  color: var(--muted);
}
.action-error {
  margin-top: var(--sp-2);
}
.approvals {
  color: var(--text-2);
}
.reviewer {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-family: var(--mono);
}
.reviewer .approved {
  color: var(--run);
}
.reviewer-mark {
  color: var(--faint);
}
.reviewer-mark.approved {
  color: var(--run);
}
</style>
