<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import type {
  PullRequestCommentPosition,
  PullRequestDiscussion,
} from "@ai-projector/core/modules/workspace/index.ts";
import UiBadge from "../../../../../common/ui/UiBadge.vue";
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiCard from "../../../../../common/ui/UiCard.vue";
import UiControl from "../../../../../common/ui/UiControl.vue";
import UiHeading from "../../../../../common/ui/UiHeading.vue";
import UiHint from "../../../../../common/ui/UiHint.vue";
import UiInline from "../../../../../common/ui/UiInline.vue";
import { absoluteTime, relativeTime } from "../../../../../common/utilities/commit-format.ts";
import { countRu } from "../../../../../common/utilities/plural.ts";
import TrackerAuthor from "./TrackerAuthor.vue";
import TrackerReactions from "./TrackerReactions.vue";
import VisualMarkdownEditor from "./VisualMarkdownEditor.vue";

/** Обсуждения merge request: треды, ответы, разрешение обсуждений и форма нового комментария. */
const props = defineProps<{
  projectId: string;
  discussions: PullRequestDiscussion[];
  canWrite: boolean;
  supportsWrite: boolean;
  canOpenDiff: boolean;
  host: string;
  submittingComment: boolean;
  replyingId: string;
  resolvingId: string;
}>();

const emit = defineEmits<{
  open: [path: string];
  openFile: [path: string];
  createComment: [payload: { body: string; thread: boolean; done: () => void }];
  reply: [payload: { discussionId: string; body: string; done: () => void }];
  resolve: [payload: { discussionId: string; resolved: boolean }];
}>();

const commentBody = ref("");
const startThread = ref(false);
const replyOpen = reactive<Record<string, boolean>>({});
const replyDraft = reactive<Record<string, string>>({});
const expandedResolved = reactive<Record<string, boolean>>({});

const resolvableCount = computed(() => props.discussions.filter((item) => item.resolvable).length);
const unresolvedCount = computed(
  () => props.discussions.filter((item) => item.resolvable && !item.resolved).length,
);

function positionLabel(position?: PullRequestCommentPosition): string {
  if (!position) return "";
  const line = position.line ?? position.oldLine;
  return line ? `${position.path}:${line}` : position.path;
}

function isCollapsed(discussion: PullRequestDiscussion): boolean {
  return discussion.resolvable && discussion.resolved && !expandedResolved[discussion.id];
}

function toggleCollapsed(id: string) {
  expandedResolved[id] = !expandedResolved[id];
}

function openReply(id: string) {
  replyOpen[id] = true;
}

function closeReply(id: string) {
  replyOpen[id] = false;
  replyDraft[id] = "";
}

function submitComment() {
  const body = commentBody.value.trim();
  if (!body || props.submittingComment) return;
  emit("createComment", {
    body,
    thread: startThread.value,
    done: () => {
      commentBody.value = "";
      startThread.value = false;
    },
  });
}

function submitReply(discussionId: string) {
  const body = (replyDraft[discussionId] ?? "").trim();
  if (!body || props.replyingId === discussionId) return;
  emit("reply", {
    discussionId,
    body,
    done: () => closeReply(discussionId),
  });
}

function onCommentKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    submitComment();
  }
}

function onReplyKeydown(discussionId: string, event: KeyboardEvent) {
  if (event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    submitReply(discussionId);
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeReply(discussionId);
  }
}
</script>

<template>
  <section class="discussions">
    <div class="section-head">
      <UiHeading as="h3" size="sm" tone="secondary" :space-after="0">Обсуждение</UiHeading>
      <UiBadge v-if="resolvableCount && unresolvedCount" tone="warning">
        {{ countRu(unresolvedCount, "нерешённое", "нерешённых", "нерешённых") }}
      </UiBadge>
      <UiBadge v-else-if="resolvableCount" tone="success">Все решены</UiBadge>
    </div>

    <UiHint v-if="!discussions.length" size="xs" leading="inherit" :space-before="2" class="note">
      Комментариев нет
    </UiHint>

    <ul v-else class="discussion-list">
      <UiCard
        as="li"
        appearance="frame"
        v-for="discussion in discussions"
        :key="discussion.id"
        class="discussion"
        :class="{ resolved: discussion.resolvable && discussion.resolved }"
      >
        <div v-if="discussion.resolvable || discussion.notes[0]?.position" class="discussion-bar">
          <button
            v-if="discussion.notes[0]?.position && canOpenDiff"
            type="button"
            class="position-link"
            :title="`Открыть diff ${discussion.notes[0].position.path}`"
            @click="emit('openFile', discussion.notes[0].position.path)"
          >
            {{ positionLabel(discussion.notes[0].position) }}
          </button>
          <span v-else-if="discussion.notes[0]?.position" class="position-label">
            {{ positionLabel(discussion.notes[0].position) }}
          </span>
          <UiBadge v-if="discussion.resolvable && discussion.resolved" tone="success">
            Решено{{ discussion.resolvedBy?.login ? ` · ${discussion.resolvedBy.login}` : "" }}
          </UiBadge>
          <UiBadge v-else-if="discussion.resolvable" tone="warning">Не решено</UiBadge>
          <div class="bar-actions">
            <UiButton
              v-if="discussion.resolvable && discussion.resolved"
              size="sm"
              appearance="quiet"
              @click="toggleCollapsed(discussion.id)"
            >
              {{ isCollapsed(discussion) ? "Показать" : "Свернуть" }}
            </UiButton>
            <UiButton
              v-if="canWrite && discussion.resolvable"
              size="sm"
              appearance="outline"
              data-command="ide.mergeRequest.discussion.resolve"
              :busy="resolvingId === discussion.id"
              :disabled="!!resolvingId && resolvingId !== discussion.id"
              @click="
                emit('resolve', {
                  discussionId: discussion.id,
                  resolved: !discussion.resolved,
                })
              "
            >
              {{ discussion.resolved ? "Открыть снова" : "Решить" }}
            </UiButton>
          </div>
        </div>

        <div v-if="isCollapsed(discussion)" class="collapsed-preview">
          <TrackerAuthor
            v-if="discussion.notes[0]"
            :author="discussion.notes[0].author"
            :size="16"
          />
          <span class="collapsed-count">
            {{ countRu(discussion.notes.length, "комментарий", "комментария", "комментариев") }}
          </span>
        </div>

        <template v-else>
          <div
            v-for="(note, index) in discussion.notes"
            :key="note.id"
            class="note-item"
            :class="{ reply: index > 0 }"
          >
            <UiInline as="p" class="comment-meta" align="stretch">
              <TrackerAuthor :author="note.author" :size="16" />
              <span v-if="note.createdAt" :title="absoluteTime(note.createdAt)">
                {{ relativeTime(note.createdAt) }}
              </span>
            </UiInline>
            <VisualMarkdownEditor
              v-if="note.body"
              :content="note.body"
              path=""
              :project-id="projectId"
              :editable="false"
              compact
              @open="emit('open', $event)"
            />
            <TrackerReactions :reactions="note.reactions ?? []" />
          </div>

          <div v-if="canWrite && !discussion.individualNote" class="reply-area">
            <form
              v-if="replyOpen[discussion.id]"
              class="reply-form"
              @submit.prevent="submitReply(discussion.id)"
            >
              <textarea
                v-model="replyDraft[discussion.id]"
                class="composer-input"
                rows="3"
                placeholder="Написать ответ… (Ctrl+Enter — отправить)"
                :disabled="replyingId === discussion.id"
                @keydown="onReplyKeydown(discussion.id, $event)"
              />
              <UiInline class="composer-actions" :gap="2">
                <UiButton
                  type="submit"
                  size="sm"
                  appearance="solid"
                  data-command="ide.mergeRequest.discussion.reply"
                  :busy="replyingId === discussion.id"
                  :disabled="
                    !(replyDraft[discussion.id] ?? '').trim() ||
                    (!!replyingId && replyingId !== discussion.id)
                  "
                >
                  Ответить
                </UiButton>
                <UiButton
                  size="sm"
                  appearance="quiet"
                  :disabled="replyingId === discussion.id"
                  @click="closeReply(discussion.id)"
                >
                  Отмена
                </UiButton>
              </UiInline>
            </form>
            <UiButton v-else size="sm" appearance="quiet" @click="openReply(discussion.id)">
              Ответить
            </UiButton>
          </div>
        </template>
      </UiCard>
    </ul>

    <form v-if="canWrite" class="comment-composer" @submit.prevent="submitComment">
      <textarea
        v-model="commentBody"
        class="composer-input"
        rows="3"
        placeholder="Написать комментарий… (Ctrl+Enter — отправить)"
        :disabled="submittingComment"
        @keydown="onCommentKeydown"
      />
      <div class="composer-footer">
        <UiInline as="label" class="thread-toggle" :gap="2">
          <UiControl v-model="startThread" type="checkbox" :disabled="submittingComment" />
          <span>Начать обсуждение (требует решения)</span>
        </UiInline>
        <UiButton
          type="submit"
          size="sm"
          appearance="solid"
          data-command="ide.mergeRequest.comment.create"
          :busy="submittingComment"
          :disabled="!commentBody.trim()"
        >
          {{ startThread ? "Начать обсуждение" : "Комментировать" }}
        </UiButton>
      </div>
    </form>

    <UiHint v-else-if="supportsWrite" size="xs" leading="inherit" :space-before="2" class="note">
      Подключите {{ host }} в настройках, чтобы комментировать, одобрять и решать обсуждения.
    </UiHint>
  </section>
</template>

<style scoped>
.discussions {
  margin-top: var(--sp-4);
}
.section-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-bottom: var(--sp-2);
}
.discussion-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
.discussion.resolved {
  opacity: 0.85;
}
.discussion-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-bottom: var(--sp-2);
  padding-bottom: var(--sp-2);
  border-bottom: 1px solid var(--line);
}
.bar-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  margin-left: auto;
}
.position-link,
.position-label {
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--text-2);
  background: var(--bg-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  padding: 1px 6px;
}
.position-link {
  cursor: pointer;
}
.position-link:hover {
  border-color: var(--line-strong);
  color: var(--text);
}
.collapsed-preview {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.collapsed-count {
  color: var(--faint);
}
.note-item + .note-item {
  margin-top: var(--sp-3);
  padding-top: var(--sp-3);
  border-top: 1px solid var(--line);
}
.note-item.reply {
  padding-left: var(--sp-3);
  border-left: 2px solid var(--line);
}
.comment-meta {
  margin: 0 0 var(--sp-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.reply-area {
  margin-top: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px solid var(--line);
}
.reply-form,
.comment-composer {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.comment-composer {
  margin-top: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
}
.composer-input {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  min-height: 72px;
  padding: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: var(--fs-xs);
  line-height: 1.45;
}
.composer-input:focus {
  outline: none;
  border-color: var(--accent);
}
.composer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.thread-toggle {
  font-size: var(--fs-xs);
  color: var(--muted);
  cursor: pointer;
}
.composer-actions {
  justify-content: flex-start;
}
</style>
