<script setup lang="ts">
import ProjectorIcon from "../../../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiControl, { type UiControlHandle } from "../../../../../common/ui/UiControl.vue";
import { nextTick, ref, watch } from "vue";
import { formatLineLabel, formatLineRange } from "../lib/review-message.ts";
import {
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_ORDER,
  reviewSnippetLines,
  reviewStatusOf,
} from "../lib/review-groups.ts";
import type { ReviewComment } from "../lib/review-session.ts";

const props = defineProps<{
  comment: ReviewComment;
  path: string;
  editing: boolean;
  run: (id: string, args?: unknown) => unknown;
}>();
const emit = defineEmits<{ "start-edit": []; "end-edit": [] }>();
const editDraft = ref("");
const editError = ref("");
const editInput = ref<UiControlHandle[] | UiControlHandle>();

watch(
  () => props.editing,
  async (editing) => {
    if (!editing) {
      editError.value = "";
      return;
    }
    editDraft.value = props.comment.text;
    editError.value = "";
    await nextTick();
    const handle = Array.isArray(editInput.value) ? editInput.value[0] : editInput.value;
    handle?.focus();
  },
);

function cancelEdit() {
  editDraft.value = "";
  editError.value = "";
  emit("end-edit");
}

async function saveEdit() {
  const value = editDraft.value.trim();
  if (!value) return;
  try {
    await props.run("ide.review.comment.update", { id: props.comment.id, text: value });
    emit("end-edit");
  } catch (err) {
    editError.value = err instanceof Error ? err.message : "Не удалось сохранить замечание";
  }
}

function onEditKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    cancelEdit();
  } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void saveEdit();
  }
}
</script>

<template>
  <li class="remark">
    <div class="remark-head">
      <button
        type="button"
        class="line-jump"
        :title="`Перейти к ${path}:${formatLineRange(comment.from, comment.to)}`"
        data-command="ide.review.comment.open"
        @click="run('ide.review.comment.open', { id: comment.id })"
      >
        <span class="line-badge">{{ formatLineLabel(comment.from, comment.to) }}</span>
        <ProjectorIcon name="corner-down-right" class="jump-icon" aria-hidden="true" />
      </button>
      <div class="remark-actions">
        <UiButton
          v-for="status in REVIEW_STATUS_ORDER"
          :key="status"
          size="sm"
          appearance="quiet"
          :active="reviewStatusOf(comment) === status"
          :aria-pressed="reviewStatusOf(comment) === status"
          data-command="ide.review.comment.status"
          @click="run('ide.review.comment.status', { id: comment.id, status })"
        >
          {{ REVIEW_STATUS_LABELS[status] }}
        </UiButton>
        <UiButton
          v-if="!editing"
          shape="icon"
          size="sm"
          title="Изменить замечание"
          aria-label="Изменить замечание"
          data-command="ide.review.comment.update"
          @click="emit('start-edit')"
        >
          <ProjectorIcon name="pencil" aria-hidden="true" />
        </UiButton>
        <UiButton
          shape="icon"
          size="sm"
          tone="danger"
          title="Удалить замечание"
          aria-label="Удалить замечание"
          data-command="ide.review.comment.remove"
          @click="run('ide.review.comment.remove', { id: comment.id })"
        >
          <ProjectorIcon name="trash-2" aria-hidden="true" />
        </UiButton>
      </div>
    </div>

    <button
      v-if="comment.snippet"
      type="button"
      class="snippet"
      :title="`Перейти к ${path}:${formatLineRange(comment.from, comment.to)}`"
      data-command="ide.review.comment.open"
      @click="run('ide.review.comment.open', { id: comment.id })"
    >
      <span v-for="line in reviewSnippetLines(comment)" :key="line.number" class="snippet-row">
        <span class="snippet-no">{{ line.number }}</span>
        <span class="snippet-code">{{ line.text || " " }}</span>
      </span>
    </button>

    <form v-if="editing" class="edit-form" @submit.prevent="saveEdit">
      <UiControl
        ref="editInput"
        as="textarea"
        v-model="editDraft"
        :rows="3"
        aria-label="Текст замечания"
        @keydown="onEditKeydown"
      />
      <p v-if="editError" class="edit-error" role="alert">{{ editError }}</p>
      <div class="edit-actions">
        <UiButton size="sm" @click="cancelEdit">Отмена</UiButton>
        <UiButton type="submit" size="sm" appearance="solid" :disabled="!editDraft.trim()">
          Сохранить
        </UiButton>
      </div>
    </form>
    <p v-else class="remark-text">{{ comment.text }}</p>
  </li>
</template>

<style scoped>
.remark {
  padding: 10px var(--sp-3) var(--sp-3);
  border-top: 1px solid var(--line);
}
.remark-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-bottom: 6px;
}
.line-jump {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 6px;
  margin-left: -6px;
  border-radius: var(--r-sm);
  color: var(--muted);
}
.line-jump:hover {
  background: var(--hover);
  color: var(--text);
}
.line-badge {
  font: var(--fs-2xs) var(--mono);
  color: var(--accent);
}
.jump-icon {
  width: 12px;
  height: 12px;
  opacity: 0.55;
}
.line-jump:hover .jump-icon {
  opacity: 1;
}
.remark-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.remark-actions :deep(svg) {
  width: 13px;
  height: 13px;
}
.snippet {
  display: block;
  width: 100%;
  margin: 0 0 var(--sp-2);
  padding: 6px 0;
  border: 1px solid var(--line);
  border-left: 2px solid color-mix(in srgb, var(--accent) 60%, transparent);
  border-radius: var(--r-sm);
  background: var(--bg);
  text-align: left;
  overflow-x: auto;
}
.snippet:hover {
  border-color: var(--line-strong);
  border-left-color: var(--accent);
}
.snippet-row {
  display: flex;
  gap: 10px;
  padding: 0 10px;
  font: var(--fs-2xs) / 1.5 var(--mono);
  white-space: pre;
}
.snippet-no {
  flex-shrink: 0;
  min-width: 28px;
  text-align: right;
  color: var(--faint);
  user-select: none;
}
.snippet-code {
  color: var(--text-2);
}
.remark-text {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: var(--lh);
  color: var(--text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.edit-form {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.edit-error {
  margin: 0;
  color: var(--err);
  font-size: var(--fs-xs);
}
.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
</style>
