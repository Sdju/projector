<script setup lang="ts">
import UiPanel from "../../../common/ui/UiPanel.vue";
import ImageModal from "../../../common/ui/ImageModal.vue";
import { computed, onBeforeUnmount, provide, ref, shallowRef } from "vue";
import { provideWidgetChat, widgetReplyKey } from "../../widget-runtime/index.ts";
import { workspaceRequest } from "../../workspace-api/index.ts";
import { activateChat, provideChatContext, registerChat } from "../../agent-core/index.ts";
import { chatDropHandlers } from "../lib/chat-drop.ts";
import { downloadChat as saveChatMarkdown } from "../lib/export.ts";
import { createChatController } from "../model/chat-controller.ts";
import { useChatViewport } from "../model/chat-viewport.ts";
import { useChatZenFocus } from "../model/chat-zen.ts";
import { useChatInputActions } from "../model/use-chat-input-actions.ts";
import { useChatQuotaResume } from "../model/use-quota-resume.ts";
import { useAgentChatSession } from "../model/chat-session.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentBackendId } from "../../agent-core/index.ts";
import { useChatFeatures } from "../model/chat-features.ts";
import { useChatComposer } from "../model/chat-composer.ts";
import { useChatInteractions } from "../model/chat-interactions.ts";
import type { ChatComposerHandle, ChatControlsHandle } from "../modules/composer/index.ts";
import { AgentComposer, AgentControls } from "../modules/composer/index.ts";
import AgentWelcome from "./AgentWelcome.vue";
import AgentChatHistory from "./AgentChatHistory.vue";
import AgentChatTimeline from "./AgentChatTimeline.vue";
import AgentContextMeter from "./AgentContextMeter.vue";
import AgentChipPreview from "./AgentChipPreview.vue";
import AgentChatHeader from "./AgentChatHeader.vue";
import AgentChatDock from "./AgentChatDock.vue";
import AgentChatTurns from "./AgentChatTurns.vue";
import { AgentTaskView } from "../../agent-turns/index.ts";

interface ElementHandle {
  element?: HTMLElement;
}
interface ChatComposerElement extends ChatComposerHandle {
  focus(): void;
  acceptsDrag(data: DataTransfer | null): boolean;
  dropData(data: DataTransfer): boolean;
  beginDrag(): void;
  endDrag(): void;
}

const props = withDefaults(
  defineProps<{
    projectId: string;
    backend?: AgentBackendId;
    chatId?: string;
    worktree?: string;
    role?: AgentRoleSnapshot;
  }>(),
  { backend: "projector", chatId: undefined, role: undefined },
);
const emit = defineEmits<{ title: [title: string] }>();
const session = useAgentChatSession(props, emit);
const features = useChatFeatures(props, session);
const {
  backend,
  plain,
  agentName,
  unavailable,
  agentUnavailable,
  api,
  agent,
  chatKey,
  turns,
  loading,
  draft,
  draftParts,
  busy,
  error,
  phase,
  permissions,
  questions,
  secrets,
  controls,
  setControl,
  selection,
  roleSnapshot,
  capabilities,
  sessions,
  sessionsLoading,
  sessionsError,
  recentLoading,
  recentError,
  loadSessions,
  loadRecent,
  changeSession,
  resumeSession,
  removeSession,
  send,
  queue,
  sendQueuedNow,
  injectQueued,
  removeQueued,
  clear,
  showVersion,
  canRewindFiles,
  isolate,
  featureOverrides,
  setFeatureOverrides,
  judgeOverride,
  setJudgeOverride,
  release,
  cancelEdit,
  editing,
  stop,
  decide,
  answer,
  answerSecret,
  secretShows,
  dismissSecretShow,
  mergeCopy,
  discardCopy,
} = session;
const {
  jobsState,
  chatUsage,
  latestContext,
  side,
  slashCommands,
  fork,
  forkMessage,
  recentChats,
  openRecentChat,
  openAgent,
  tasks,
  viewingTask,
  viewed,
  viewTask,
  taskInTab,
} = features;

const history = ref<ElementHandle>();
const log = computed(() => history.value?.element);
const controlsMenu = ref<ChatControlsHandle>();
const composer = ref<ChatComposerElement>();
const chatDrop = chatDropHandlers(() => composer.value);
const panel = ref<ElementHandle>();
const root = computed(() => panel.value?.element);
const activeSession = computed(
  () => turns.value.findLast((turn) => turn.role === "assistant")?.session?.id,
);
const editableSessions = computed(() => !plain.value || !!capabilities.value.editSessions);
const deletableSessions = computed(() => !plain.value || !!capabilities.value.deleteSessions);

const {
  navigation,
  showTimeline,
  firstShown,
  shown,
  hidden,
  loadEarlier,
  away,
  trackScroll,
  toBottom,
} = useChatViewport({
  projectId: () => props.projectId,
  chatKey,
  turns,
  loading,
  viewed: () => !!viewed.value,
  log,
  root,
  requestCounts: () => [permissions.value.length, questions.value.length, secrets.value.length],
  focusComposer: () => composer.value?.focus(),
});
const zenMode = useChatZenFocus({
  projectId: props.projectId,
  chatKey,
  viewed: viewingTask,
  root,
  focusComposer: () => composer.value?.focus(),
});
// The project folder: edited files and dropped paths are shown relative to it.
const projectRoot = ref("");
void workspaceRequest(props.projectId, "root")
  .then((data) => (projectRoot.value = data.root))
  .catch(() => {});

const contextShare = computed(() =>
  latestContext.value ? latestContext.value.used / Math.max(1, latestContext.value.size) : 0,
);
const {
  copy,
  copyInfo,
  copyWorking,
  copyNote,
  endCopy,
  editFrom,
  plan,
  lens,
  rewinding,
  rewindPreview,
  rewindPreviewError,
  rewindResult,
  rewindWorking,
  askRewind,
  previewRewind,
  rewindTo,
  confirmRewind,
  closeRewind,
  precedingUser,
  canRevert,
  editMessage,
  retryMessage,
  autoCompactEnabled,
  compact,
} = useChatInteractions({
  session,
  contextShare,
  toBottom,
  focusComposer: () => composer.value?.focus(),
});
const {
  mcp,
  loadMcp,
  answerFormFor,
  submitTurnForm,
  runWorkflowPreset,
  composerForm,
  openPresetForm,
  closePresetForm,
  submitComposerPreset,
  doctorProgress,
  answerDoctorReport,
  retryDoctor,
  openChip,
  chipPreview,
  copied,
  copyMessage,
  dismissError,
  bannerError,
} = useChatComposer({ props, session, toBottom });

async function openHistory() {
  await Promise.all([agentUnavailable.value ? undefined : loadSessions(), loadRecent()]);
}
/** Шапка задачи, вместо которой чат показывает свои инструменты: отдельной полосы над ней нет. */
const taskHead = shallowRef<HTMLElement>();
const setTaskHead = (el: unknown) => (taskHead.value = (el as HTMLElement | null) ?? undefined);

const controller = createChatController({
  projectId: props.projectId,
  backend: backend,
  label: agentName.value,
  chat: agent,
  visible: () => !!root.value && root.value.getClientRects().length > 0,
  composer: () => composer.value,
  controls: () => controlsMenu.value,
  pendingForm: () => composerForm.value,
  fork,
  compact,
  rewindTo,
  lens,
  side,
});
onBeforeUnmount(registerChat(controller));

// Components in the answers write back into this chat; a busy agent queues the message.
provide(widgetReplyKey, (text) => {
  void toBottom();
  void send(text);
});
provideWidgetChat({
  chatId: chatKey,
  agentId: backend,
  projectId: props.projectId,
});
provideChatContext(props.projectId, api);
const { submit, continueTurn, suggest, newChat } = useChatInputActions({
  draft,
  draftParts,
  send,
  side,
  clear,
  toBottom,
  resetAway: () => (away.value = false),
  focus: () => composer.value?.focus(),
  closeForm: closePresetForm,
});
const quotaResume = useChatQuotaResume(chatKey, turns, busy, continueTurn, (message) => {
  error.value = message;
});
onBeforeUnmount(() => release());
function downloadChat() {
  saveChatMarkdown(turns.value, agentName.value, backend);
}
</script>

<template>
  <UiPanel
    ref="panel"
    class="agent-chat"
    :class="{ zen: zenMode }"
    aria-label="Чат с агентом"
    @focusin="activateChat(controller)"
    @pointerdown.capture="activateChat(controller)"
    @dragenter="chatDrop.dragenter"
    @dragover="chatDrop.dragover"
    @dragleave="chatDrop.dragleave"
    @drop="chatDrop.drop"
  >
    <AgentChatHeader
      v-model:isolate="isolate"
      :task-head="taskHead"
      :zen="zenMode"
      :compact="!!taskHead"
      :lens="lens.state.open"
      :side="side.state.open"
      :can-download="turns.length > 0"
      :can-isolate="plain && !turns.length && !worktree"
      :backend="backend"
      :chat="chatKey"
      :loading="loading"
      :feature-overrides="featureOverrides"
      :judge-override="judgeOverride"
      :role="roleSnapshot"
      :agent-unavailable="agentUnavailable"
      :sessions="sessions"
      :sessions-loading="sessionsLoading"
      :sessions-error="sessionsError"
      :active-session="activeSession"
      :editable-sessions="editableSessions"
      :deletable-sessions="deletableSessions"
      :busy="busy"
      :has-turns="turns.length > 0"
      :recent-chats="recentChats"
      :recent-loading="recentLoading"
      :recent-error="recentError"
      :unavailable-agent="unavailable"
      @lens="lens.toggle()"
      @side="side.toggle()"
      @download="downloadChat"
      @update:feature-overrides="setFeatureOverrides"
      @update:judge-override="setJudgeOverride"
      @open-history="openHistory"
      @change-session="changeSession"
      @remove="(target) => void removeSession(target).catch(() => {})"
      @pick="(id) => void resumeSession(id).catch(() => {})"
      @open-recent="openRecentChat"
      @new-chat="newChat"
    />
    <p v-if="plain && worktree && !turns.length" class="compact-hint">
      Рабочая копия · <code>projector/{{ worktree }}</code>
    </p>
    <AgentChatHistory
      v-show="!viewed"
      ref="history"
      :loading="loading"
      :empty="!turns.length"
      :hidden="hidden"
      :zen="zenMode"
      :chat-key="chatKey"
      @scroll="trackScroll"
      @load-earlier="loadEarlier"
    >
      <template #welcome>
        <AgentWelcome
          :plain="plain"
          :agent-name="agentName"
          :role="roleSnapshot"
          :role-name="roleSnapshot?.name"
          :project-id="projectId"
          @suggest="suggest"
          @open="openAgent"
          @form="openPresetForm"
          @workflow="runWorkflowPreset"
        />
      </template>
      <AgentChatTurns
        :turns="turns"
        :shown="shown"
        :hidden="hidden"
        :first-shown="firstShown"
        :role="roleSnapshot"
        :chat-usage="chatUsage"
        :root="projectRoot"
        :answer-form-for="answerFormFor"
        :lens="lens"
        :answer-doctor-report="answerDoctorReport"
        :doctor-progress="doctorProgress"
        :scheduled-resume-id="quotaResume.scheduledId.value"
        :busy="busy"
        :copied-turn-id="copied"
        :edit-from="editFrom"
        :phase="phase"
        :can-revert="canRevert"
        @copy="copyMessage"
        @open="openChip"
        @edit="editMessage"
        @form-submit="submitTurnForm"
        @rewind="askRewind"
        @retry="retryMessage"
        @quota-resume="quotaResume.toggle"
        @fork="forkMessage"
        @continue="continueTurn"
        @version="showVersion"
        @open-file="(path) => openChip({ type: 'file', path })"
        @revert="(id) => askRewind(precedingUser(id), 'files')"
        @doctor-retry="retryDoctor"
      />
      <template #timeline>
        <AgentChatTimeline
          v-if="showTimeline"
          :turns="turns"
          @select="(id) => navigation.run('ide.agent.chat.request.go', { turnId: id })"
        />
      </template>
    </AgentChatHistory>
    <AgentTaskView
      v-if="viewed"
      :detail="viewed"
      :project-id="projectId"
      :backend="backend"
      :selection="selection"
      embedded
      @back="viewingTask = ''"
      @tab="taskInTab(viewed.task.id)"
    >
      <template #tools>
        <span :ref="setTaskHead" class="task-head-tools" />
      </template>
    </AgentTaskView>
    <AgentChatDock
      :zen-mode="zenMode"
      :editing="editing"
      :away="away"
      :busy="busy"
      :plain="plain"
      :jobs="jobsState.jobs"
      :has-requests="jobsState.hasRequests"
      :permissions="permissions"
      :questions="questions"
      :secrets="secrets"
      :secret-shows="secretShows"
      :rewinding="rewinding"
      :can-rewind-files="canRewindFiles"
      :rewind-preview="rewindPreview"
      :rewind-preview-error="rewindPreviewError"
      :rewind-result="rewindResult"
      :rewind-working="rewindWorking"
      :root="projectRoot"
      :copy="copy"
      :copy-info="copyInfo"
      :copy-working="copyWorking"
      :copy-note="copyNote"
      :side="side"
      :can-compact="!!capabilities.compact"
      :compact-hint-at="capabilities.compact?.hintAt ?? 0"
      :compact-auto-at="capabilities.compact?.autoAt ?? 0"
      :context-share="contextShare"
      :auto-compact-enabled="autoCompactEnabled"
      :chat="chatKey"
      :tasks="tasks"
      :plan="plan"
      :queue="queue"
      :viewing-task="viewingTask"
      :project-id="projectId"
      :backend="backend"
      :selection="selection"
      :can-inject="!!capabilities.inject"
      @cancel-edit="cancelEdit"
      @to-bottom="toBottom"
      @decide="decide"
      @answer="answer"
      @answer-secret="answerSecret"
      @dismiss-secret="dismissSecretShow"
      @jobs-answered="jobsState.refresh"
      @rewind-scope="previewRewind"
      @rewind-confirm="confirmRewind"
      @rewind-cancel="closeRewind"
      @worktree-merge="endCopy(mergeCopy)"
      @worktree-discard="endCopy(discardCopy)"
      @compact="compact"
      @jobs-open="jobsState.open"
      @view-task="viewTask"
      @task-in-tab="taskInTab"
      @send-now="sendQueuedNow"
      @inject-queue="injectQueued"
      @remove-queue="removeQueued"
    />
    <AgentComposer
      v-show="!agentUnavailable && !viewed && !zenMode"
      ref="composer"
      v-model="draft"
      v-model:parts="draftParts"
      :project-id="projectId"
      :quote-root="log"
      :commands="slashCommands"
      :busy="busy"
      :started-at="turns.findLast((turn) => turn.role === 'assistant')?.at"
      :error="bannerError"
      :copied="!!copied"
      :form="composerForm"
      :editing="!!editing"
      :dropping="chatDrop.over.value"
      @submit="submit"
      @form-submit="submitComposerPreset"
      @open="openChip"
      @fail="(message) => (error = message)"
      @dismiss="dismissError"
      @stop="stop"
    >
      <template v-if="latestContext" #status>
        <AgentContextMeter :context="latestContext" />
      </template>
      <template v-if="controls.length" #controls>
        <AgentControls
          ref="controlsMenu"
          :controls="controls"
          :disabled="busy"
          :mcp="mcp"
          @opened="loadMcp"
          @change="setControl"
        />
      </template>
    </AgentComposer>
    <AgentChipPreview :project-id="projectId" :scope="root" />
    <ImageModal
      v-if="chipPreview"
      :src="chipPreview.src"
      :alt="chipPreview.alt"
      @close="chipPreview = undefined"
    />
  </UiPanel>
</template>
<style scoped>
.agent-chat {
  --chat-width: 680px;
  min-width: 0;
  background: var(--theme-panel-background, var(--bg));
  container-type: inline-size;
  position: relative;
}
.agent-chat.zen .dock:has(.requests) {
  padding-bottom: var(--sp-4);
}
.compact-hint {
  margin: 0 0 var(--sp-2);
  color: var(--warn);
  font-size: var(--fs-2xs);
}
@media (prefers-reduced-motion: reduce) {
  .agent-chat *,
  .agent-chat *::before {
    animation: none;
    transition: none;
  }
}
</style>
