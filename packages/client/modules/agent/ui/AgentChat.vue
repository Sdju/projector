<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
} from "vue";
import { provideWidgetChat, widgetReplyKey } from "../../widget-runtime/index.ts";
import { useIdeCommands } from "../../ide/index.ts";
import { workspaceRequest } from "../../workspace-api/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import {
  activateChat,
  agentCommandHandler,
  agentLabel,
  chatsOf,
  isBuiltinAgent,
  provideChatContext,
  registerChat,
  shownPlan,
  useAgent,
  selectedProviderOption,
  type AgentBackendId,
  type ChatUsage,
} from "../../agent-core/index.ts";
import { openAgentChat } from "../model/open-agent.ts";
import { chatDropHandlers } from "../lib/chat-drop.ts";
import { useChatBranch } from "../model/chat-branch.ts";
import { createChatController } from "../model/chat-controller.ts";
import { useChatReadout } from "../model/chat-readout.ts";
import { AgentActivityDock, AgentJobRequests, useChatJobs } from "../modules/jobs/index.ts";
import {
  AgentPermissions,
  AgentQuestions,
  AgentSecrets,
  AgentTaskView,
  AgentTurn,
  useAgentLens,
  useChatTaskView,
} from "../../agent-turns/index.ts";
import {
  AgentRewind,
  AgentSideQuestion,
  AgentWorktree,
  useMcpServers,
  useRewindPanel,
  useSideQuestion,
  useWorktreePanel,
} from "../modules/panels/index.ts";
import { useAutoCompact } from "../model/use-auto-compact.ts";
import { bannerErrorOf } from "../model/banner-error.ts";
import { useChatInputActions } from "../model/use-chat-input-actions.ts";
import { useChatQuotaResume } from "../model/use-quota-resume.ts";
import { useStartPreset } from "../model/start-preset.ts";
import { useAnswerForm } from "../model/answer-form.ts";
import { useAnswerDoctor } from "../model/answer-doctor.ts";
import UiPanel from "../../../common/ui/UiPanel.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiTooltip from "../../../common/ui/UiTooltip.vue";
import { useChatViewport } from "../model/chat-viewport.ts";
import AgentChatHistory from "./AgentChatHistory.vue";
import { type AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";
import { startWorkflowPreset } from "../../agent-presets/index.ts";
import AgentWelcome from "./AgentWelcome.vue";
import AgentChatTimeline from "./AgentChatTimeline.vue";
import { AgentComposer, AgentControls } from "../modules/composer/index.ts";
import AgentContextMeter from "./AgentContextMeter.vue";
import AgentChipPreview from "./AgentChipPreview.vue";
import ImageModal from "../../../common/ui/ImageModal.vue";
import AgentChatOptions from "./AgentChatOptions.vue";
import AgentSessions from "./AgentSessions.vue";
import { useChipActions } from "../model/use-chip-actions.ts";
import { downloadChat as saveChatMarkdown } from "../lib/export.ts";
import { previousUser } from "../lib/previous-user.ts";
import { AgentSecretShow, useSecretShows } from "../../agent-secret-show/index.ts";
import { useChatZenFocus } from "../model/chat-zen.ts";
import { useChatCopy } from "../model/use-chat-copy.ts";
import { useAgentChatTabTitle } from "../model/chat-titles.ts";
import { chatUsageByTurn } from "../model/chat-usage.ts";
import { RoleAvatar } from "../../agent-roles/index.ts";
import {
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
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
/** External agents are plain coding agents: no Projector tools, their own approvals. */
const plain = computed(() => !isBuiltinAgent(props.backend));
const agentName = computed(() => agentLabel(props.backend));
const unavailable = (backend: string) => backend !== "projector" && !clientAgentByBackend(backend);
const agentUnavailable = computed(() => unavailable(props.backend));
const { api } = useIdeCommands();
const agent = useAgent(
  props.projectId,
  plain.value ? undefined : agentCommandHandler(api, props.projectId),
  {
    backend: props.backend,
    chatId: props.chatId,
    worktree: props.worktree,
    role: props.role,
  },
);
const {
  key: chatKey,
  turns,
  persist,
  loading,
  draft,
  draftParts,
  busy,
  error,
  phase,
  lastEventAt,
  permissions,
  questions,
  secrets,
  controls,
  selection,
  roleSnapshot,
  capabilities,
  sessions,
  sessionsLoading,
  sessionsError,
  recent,
  recentLoading,
  recentError,
  loadControls,
  loadCommands,
  commands: agentCommands,
  setControl,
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
  edit,
  cancelEdit,
  editing,
  retry,
  showVersion,
  canRewindFiles,
  rewindFiles,
  isolate,
  featureOverrides,
  setFeatureOverrides,
  judgeOverride,
  setJudgeOverride,
  worktreeInfo,
  mergeCopy,
  discardCopy,
  clear,
  stop,
  attach,
  release,
  decide,
  answer,
  answerSecret,
} = agent;
const emit = defineEmits<{ title: [title: string] }>();
const { shows: secretShows, dismiss: dismissSecretShow } = useSecretShows(
  props.projectId,
  () => chatsOf(props.projectId)[0]?.key === chatKey,
);
const chatTitleFallback = computed(() =>
  roleSnapshot.value ? roleDisplayName(roleSnapshot.value) : agentName.value,
);
useAgentChatTabTitle(emit, props, turns, busy, sessions, chatTitleFallback);
const jobsState = useChatJobs({
  projectId: props.projectId,
  chat: chatKey,
  enabled: () => !plain.value,
  send: (text, options) => send(text, undefined, options),
  permissions,
  questions,
  secrets,
});
onMounted(() => {
  if (agentUnavailable.value) return;
  void loadControls();
  void loadCommands();
});
watch(agentUnavailable, (missing) => {
  if (missing) return;
  void loadControls();
  void loadCommands();
});
let shownUsage: Map<string, ChatUsage> | undefined;
const chatUsage = computed(() => (shownUsage = chatUsageByTurn(turns.value, shownUsage)));
const latestContext = computed(() => turns.value.findLast((turn) => turn.context)?.context);
const side = useSideQuestion({
  chat: chatKey,
  projectId: props.projectId,
  backend: props.backend,
  turns,
  busy,
  phase,
  lastEventAt,
  permissions,
  questions,
  secrets,
  queue,
  selection,
  commands: agentCommandHandler(api, props.projectId),
});
const slashCommands = computed(() => [
  { name: "btw", description: "Вопрос в сторону, не прерывая агента" },
  ...agentCommands.value,
]);
// Branching and the project's chat list sit beside the chat: see `useChatBranch`.
const {
  fork,
  forkMessage,
  recentChats,
  openRecent: openRecentChat,
} = useChatBranch({
  backend: props.backend,
  projectId: props.projectId,
  key: chatKey,
  turns: () => turns.value,
  capabilities: () => capabilities.value,
  recent: () => recent.value,
  role: () => roleSnapshot.value,
  api,
  fail: (message) => {
    error.value = message;
  },
});
// Opening a chat is a workspace command, not one of this chat's own.
function openAgent(program: string) {
  openAgentChat(api, props.projectId, program, (message) => {
    error.value = message;
  });
}
attach();
const {
  tasks,
  viewing: viewingTask,
  viewed,
  view: viewTask,
  open: taskInTab,
} = useChatTaskView({
  turns,
  openTab: (task, id) => {
    void api
      .executeCommand(
        "ide.workbench.agent.task.open",
        { chat: chatKey, task: task?.id ?? id, title: task?.title },
        { scope: `editor:${props.projectId}` },
      )
      .catch((cause) => {
        error.value = cause instanceof Error ? cause.message : "Не удалось открыть задачу";
      });
  },
});
useChatReadout({
  backend: props.backend,
  agent: agentName.value,
  busy,
  phase,
  error,
  controls,
  turns,
});
const history = ref<InstanceType<typeof AgentChatHistory>>();
const log = computed(() => history.value?.element);
const controlsMenu = ref<InstanceType<typeof AgentControls>>();
const composer = ref<InstanceType<typeof AgentComposer>>();
const chatDrop = chatDropHandlers(() => composer.value);
const panel = ref<InstanceType<typeof UiPanel>>();
const root = computed(() => panel.value?.element);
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
// MCP servers shown in the parameters island; read when it opens, as that starts a probe process.
const { mcp, load: loadMcpServers } = useMcpServers(() => props.backend, props.projectId);
const loadMcp = () => (plain.value ? loadMcpServers() : Promise.resolve());
const { copy, copyInfo, copyWorking, copyNote, endCopy } = useWorktreePanel(turns, busy, {
  worktreeInfo,
  mergeCopy,
  discardCopy,
});
// While a message is being edited, the turns its replacement will cut off are shown faded.
const editFrom = computed(() =>
  editing.value ? turns.value.findIndex((turn) => turn.id === editing.value) : -1,
);
const { pendingForm, answerFormFor, submitComposerForm, submitTurnForm } = useAnswerForm({
  turns,
  busy,
  draft,
  draftParts,
  selection,
  send,
  edit,
  projectId: props.projectId,
  persist,
});
async function runWorkflowPreset(preset: AgentPresetView, formData?: unknown) {
  if (!preset.workflowId) return;
  error.value = "";
  try {
    const run = await startWorkflowPreset(preset, props.projectId, formData);
    if (run.canvas) {
      await api.executeCommand("ide.canvas.open", {
        canvasId: run.canvas.id,
        title: run.canvas.title,
      });
    } else {
      await api.executeCommand("ide.workflow.run.open", {
        runId: run.id,
        title: run.workflowTitle,
      });
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось запустить workflow";
  }
}

/** The form the composer shows: a starter preset wins over the last answer's form. */
const {
  form: composerForm,
  open: openPresetForm,
  close: closePresetForm,
  submit: submitComposerPreset,
} = useStartPreset({
  turns,
  chat: () => chatKey,
  pendingForm,
  send,
  runWorkflow: runWorkflowPreset,
  submitAnswerForm: submitComposerForm,
  toBottom,
});
const {
  progress: doctorProgress,
  reportFor: answerDoctorReport,
  retry: retryAnswerDoctor,
} = useAnswerDoctor({
  turns,
  busy,
  selection,
  persist,
  projectId: props.projectId,
});
function retryDoctor(id: string) {
  const turn = turns.value.find((item) => item.id === id);
  if (turn) void retryAnswerDoctor(turn);
}
const plan = computed(() => shownPlan(turns.value, props.backend));
const contextShare = computed(() =>
  latestContext.value ? latestContext.value.used / Math.max(1, latestContext.value.size) : 0,
);
const lens = useAgentLens({ turns, busy, phase, queue, plan, selection });
// Rolling back to a message: the panel asks what to undo, shows what the files would change, then does it.
const {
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
} = useRewindPanel({ rewindFiles, edit, focus: () => composer.value?.focus() });
const precedingUser = (id: string) => previousUser(turns.value, id);
const canRevert = (id: string) => canRewindFiles(precedingUser(id));
async function editMessage(id: string) {
  edit(id);
  await nextTick();
  composer.value?.focus();
}
async function retryMessage(id: string) {
  void toBottom();
  await retry(id);
}
async function openHistory() {
  await Promise.all([agentUnavailable.value ? undefined : loadSessions(), loadRecent()]);
}
/** Шапка задачи, вместо которой чат показывает свои инструменты: отдельной полосы над ней нет. */
const taskHead = shallowRef<HTMLElement>();
const setTaskHead = (el: unknown) => (taskHead.value = (el as HTMLElement | null) ?? undefined);
const autoCompactEnabled = computed(
  () => selectedProviderOption(controls.value)?.backgroundAllowed !== false,
);
const { compact } = useAutoCompact({
  busy,
  capabilities,
  contextShare,
  autoEnabled: () => autoCompactEnabled.value,
  queue,
  turns,
  error,
  send: (text, options) => send(text, undefined, options),
  toBottom,
});
// The chat publishes itself to the workspace's commands (see `registerAgentCommands`).
const controller = createChatController({
  projectId: props.projectId,
  backend: props.backend,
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
// A file chip opens its file in the editor; an image chip opens the picture in the chat viewer.
const { open: openChip, image: chipPreview } = useChipActions(props.projectId, api, (message) => {
  error.value = message;
});
const { copied, copyError, copyMessage } = useChatCopy();
function dismissError() {
  error.value = "";
  copyError.value = "";
}
const bannerError = computed(() => bannerErrorOf(error.value, copyError.value, turns.value));
// Components in the answers write back into this chat; a busy agent queues the message.
provide(widgetReplyKey, (text) => {
  void toBottom();
  void send(text);
});
provideWidgetChat({
  chatId: chatKey,
  agentId: props.backend,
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
const quotaResume = useChatQuotaResume(
  chatKey,
  turns,
  busy,
  continueTurn,
  (m) => (error.value = m),
);
onBeforeUnmount(() => release());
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
    <Teleport :to="taskHead" :disabled="!taskHead">
      <AgentChatOptions
        :zen="zenMode"
        :compact="!!taskHead"
        :lens="lens.state.open"
        :side="side.state.open"
        :can-download="turns.length > 0"
        :can-isolate="plain && !turns.length && !worktree"
        v-model:isolate="isolate"
        :backend="backend"
        :chat="chatKey"
        :loading="loading"
        :feature-overrides="featureOverrides"
        :judge-override="judgeOverride"
        @lens="lens.toggle()"
        @side="side.toggle()"
        @download="saveChatMarkdown(turns, agentName, backend)"
        @update:feature-overrides="setFeatureOverrides"
        @update:judge-override="setJudgeOverride"
      >
        <span v-if="roleSnapshot" class="role-pill" :title="`Роль: ${roleSnapshot.name}`">
          <RoleAvatar
            :avatar="roleSnapshot.avatar"
            :name="roleDisplayName(roleSnapshot)"
            :size="18"
          />
          <span class="role-pill-name">{{ roleDisplayName(roleSnapshot) }}</span>
        </span>
        <UiTooltip v-if="agentUnavailable">
          <template #default="{ describedby }">
            <span
              class="readonly-mark"
              tabindex="0"
              role="status"
              aria-label="Только чтение: агент недоступен"
              :aria-describedby="describedby"
            >
              <ProjectorIcon name="lock" aria-hidden="true" />
            </span>
          </template>
          <template #content>
            <span class="readonly-title"><strong>Только чтение</strong></span>
            <span class="readonly-line"
              >Агент недоступен: сохранённая история открыта, новые сообщения отправить
              нельзя.</span
            >
          </template>
        </UiTooltip>
        <AgentSessions
          :native="{
            sessions: agentUnavailable ? [] : sessions,
            loading: sessionsLoading,
            error: sessionsError,
          }"
          :disabled="busy"
          :active="turns.findLast((turn) => turn.role === 'assistant')?.session?.id"
          :editable="!plain || capabilities.editSessions"
          :deletable="!plain || capabilities.deleteSessions"
          :recent="{ items: recentChats, loading: recentLoading, error: recentError }"
          :agent-unavailable="unavailable"
          @open="openHistory"
          @change="changeSession"
          @remove="(target) => void removeSession(target).catch(() => {})"
          @pick="(id) => void resumeSession(id).catch(() => {})"
          @open-recent="openRecentChat"
        />
        <UiButton
          v-if="turns.length"
          shape="icon"
          size="sm"
          title="Новый чат"
          aria-label="Новый чат"
          :disabled="busy"
          @click="newChat"
        >
          <ProjectorIcon name="square-pen" aria-hidden="true" />
        </UiButton>
      </AgentChatOptions>
    </Teleport>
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
      <AgentTurn
        v-for="(turn, offset) in shown"
        :key="turn.id"
        :data-request-id="turn.role === 'user' ? turn.id : undefined"
        :turn="turn"
        :index="hidden + offset"
        :role="roleSnapshot"
        :chat-usage="chatUsage.get(turn.id)"
        :root="projectRoot"
        :promoted-form="answerFormFor(turn).promotedForm"
        :lens="turn.role === 'assistant' && turn.id === turns.at(-1)?.id ? lens : undefined"
        :doctor="answerDoctorReport(turn)"
        :doctor-live="doctorProgress.get(turn.id)"
        :resume-scheduled="quotaResume.scheduledId.value === turn.id"
        :flags="{
          busy,
          last: firstShown + offset === turns.length - 1,
          copied: copied === turn.id,
          faded: editFrom >= 0 && firstShown + offset >= editFrom,
          canRevert: canRevert(turn.id),
          formAnswered: answerFormFor(turn).formAnswered,
          phase: turn.role === 'assistant' && turn.id === turns.at(-1)?.id ? phase : undefined,
        }"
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
    <div class="dock">
      <p v-if="editing && !zenMode" class="edit-hint" role="status">
        Правка сообщения: новое заменит выделенное и всё после него, старый вариант останется
        версией.
        <button type="button" @click="cancelEdit">Отмена</button>
      </p>
      <button v-if="away" type="button" class="latest-button" @click="toBottom">
        <ProjectorIcon name="arrow-down" aria-hidden="true" />К последнему сообщению
      </button>
      <div v-if="jobsState.hasRequests || secretShows.length" class="requests">
        <AgentPermissions :permissions="permissions" @decide="decide" />
        <AgentQuestions :requests="questions" @answer="answer" />
        <AgentSecrets :requests="secrets" @answer="answerSecret" />
        <AgentSecretShow :items="secretShows" @dismiss="dismissSecretShow" />
        <AgentJobRequests v-if="!plain" :jobs="jobsState.jobs" @answered="jobsState.refresh" />
      </div>
      <AgentRewind
        v-if="rewinding && !zenMode"
        :key="rewinding.id"
        :can-files="canRewindFiles(rewinding.id)"
        :preview="rewindPreview"
        :preview-error="rewindPreviewError"
        :working="rewindWorking"
        :result="rewindResult"
        :root="projectRoot"
        :initial="rewinding.scope"
        @scope="previewRewind"
        @confirm="confirmRewind"
        @cancel="closeRewind"
      />
      <AgentWorktree
        v-if="copy && !zenMode"
        :branch="copy.branch"
        :info="copyInfo"
        :working="copyWorking || busy"
        :note="copyNote"
        @merge="endCopy(mergeCopy)"
        @discard="endCopy(discardCopy)"
      />
      <AgentSideQuestion v-if="side.state.open && !zenMode" :side="side" />
      <p
        v-if="
          capabilities.compact && contextShare >= capabilities.compact.hintAt && !busy && !zenMode
        "
        class="compact-hint"
        :class="{ urgent: autoCompactEnabled && contextShare >= capabilities.compact.autoAt }"
        role="status"
      >
        <template v-if="autoCompactEnabled && contextShare >= capabilities.compact.autoAt"
          >Контекст почти заполнен ({{ Math.round(contextShare * 100) }}%): после этого ответа он
          сожмётся сам.</template
        >
        <template v-else>Контекст заполнен на {{ Math.round(contextShare * 100) }}%.</template>
        <button type="button" @click="compact">Сжать сейчас</button>
      </p>
      <AgentActivityDock
        v-if="!zenMode"
        :jobs="jobsState.jobs"
        :chat="chatKey"
        :tasks="tasks"
        :plan="plan"
        :queue="queue"
        :busy="busy"
        :can-inject="!!capabilities.inject"
        :viewing-task="viewingTask"
        :project-id="projectId"
        :backend="backend"
        :selection="selection"
        @open="jobsState.open"
        @view="viewTask"
        @tab="taskInTab"
        @now="sendQueuedNow"
        @inject="injectQueued"
        @remove="removeQueued"
      />
    </div>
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
.role-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-right: auto;
  align-self: center;
  max-width: 220px;
  padding: 2px 8px 2px 3px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-2xs);
  font-weight: 500;
}
/* Место инструментов чата в шапке открытой задачи: строка шапки остаётся одна. */
.task-head-tools {
  display: flex;
  align-items: center;
  flex: none;
}
.task-head-tools .role-pill {
  margin-right: 0;
}
.role-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dock {
  position: relative;
  display: grid;
  gap: var(--sp-2);
  width: 100%;
  max-width: calc(var(--chat-width) + 56px);
  margin: 0 auto;
  padding: 0 var(--sp-5);
  flex-shrink: 0;
}
.dock > * {
  margin-bottom: 0;
}
.requests {
  display: grid;
  gap: var(--sp-2);
  max-height: min(45vh, 420px);
  overflow-y: auto;
  scrollbar-width: thin;
}
/* Чат только для чтения: спокойная отметка-состояние вместо предупреждения в шапке. */
.readonly-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--control-h-sm);
  height: var(--control-h-sm);
  border-radius: var(--r-md);
  color: var(--warn);
  outline: none;
  cursor: help;
}
.readonly-mark:hover,
.readonly-mark:focus-visible {
  background: var(--hover);
}
.readonly-mark svg {
  width: 15px;
  height: 15px;
  flex: none;
}
.readonly-title {
  display: block;
  margin-bottom: var(--sp-1);
}
.readonly-line {
  display: block;
}
.compact-hint {
  margin: 0 0 var(--sp-2);
  color: var(--warn);
  font-size: var(--fs-2xs);
}
.compact-hint.urgent {
  color: var(--err);
}
.latest-button {
  position: absolute;
  left: 50%;
  bottom: calc(100% + var(--sp-2));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px var(--sp-3);
  border-radius: var(--r-full);
  border: 1px solid var(--line);
  background: var(--theme-inset-background, var(--bg-2));
  color: var(--text-2);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}
.latest-button svg {
  width: 12px;
  height: 12px;
}
.edit-hint {
  margin: 0 0 var(--sp-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.edit-hint button,
.compact-hint button {
  color: var(--text-2);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.agent-chat.zen .dock:has(.requests) {
  padding-bottom: var(--sp-4);
}
@media (prefers-reduced-motion: reduce) {
  .agent-chat *,
  .agent-chat *::before {
    animation: none;
    transition: none;
  }
}
</style>
