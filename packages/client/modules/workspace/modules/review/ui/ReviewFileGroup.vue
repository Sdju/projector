<script setup lang="ts">
import UiButton from "../../../../../common/ui/UiButton.vue";
import type { ResolvedFileIcon } from "@ai-projector/core/modules/file-icons/index.ts";
import { FileIcon } from "../../../../file-icons/index.ts";
import type { ReviewCommentGroup } from "../lib/review-groups.ts";
import type { ReviewSession } from "../lib/review-session.ts";
import ReviewCommentItem from "./ReviewCommentItem.vue";

defineProps<{
  group: ReviewCommentGroup & { icon: ResolvedFileIcon };
  review: ReviewSession;
  run: (id: string, args?: unknown) => unknown;
  editingId: string | undefined;
}>();
const emit = defineEmits<{ "start-edit": [id: string]; "end-edit": [] }>();
</script>

<template>
  <section class="file-group">
    <div class="file-head">
      <button
        type="button"
        class="file-open"
        :title="`Открыть ${group.path}`"
        data-command="ide.review.comment.open"
        @click="run('ide.review.comment.open', { id: group.rows[0]!.id })"
      >
        <FileIcon :icon="group.icon" />
        <span class="file-name">{{ group.name }}</span>
        <span v-if="group.directory" class="file-dir u-truncate">{{ group.directory }}</span>
        <span v-if="group.staged" class="side-badge">Staged</span>
      </button>
      <UiButton
        size="sm"
        appearance="quiet"
        :active="review.isViewed(group.path)"
        :aria-pressed="review.isViewed(group.path)"
        data-command="ide.review.file.viewed"
        @click="
          run('ide.review.file.viewed', {
            path: group.path,
            viewed: !review.isViewed(group.path),
          })
        "
      >
        {{ review.isViewed(group.path) ? "Просмотрено ✓" : "Просмотрено" }}
      </UiButton>
      <span class="file-count">{{ group.rows.length }}</span>
    </div>
    <ul class="remarks">
      <ReviewCommentItem
        v-for="comment in group.rows"
        :key="comment.id"
        :comment="comment"
        :path="group.path"
        :editing="editingId === comment.id"
        :run="run"
        @start-edit="emit('start-edit', comment.id)"
        @end-edit="emit('end-edit')"
      />
    </ul>
  </section>
</template>

<style scoped>
.file-group {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  overflow: hidden;
}
.file-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding-right: var(--sp-3);
  background: var(--bg-3);
}
.file-open {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  text-align: left;
  font-size: var(--fs-xs);
}
.file-open:hover {
  background: var(--hover);
}
.file-name {
  flex-shrink: 0;
  font-weight: 500;
  color: var(--text);
}
.file-dir {
  flex: 1;
  min-width: 0;
  direction: rtl;
  text-align: left;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.side-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--info) 16%, transparent);
  color: var(--info);
  font: var(--fs-2xs) var(--mono);
}
.file-count {
  flex-shrink: 0;
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
}
.remarks {
  list-style: none;
  margin: 0;
  padding: 0;
}
</style>
