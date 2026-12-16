<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import type {
  AgentBackendId,
  AgentJobView,
  AgentPermission,
  AgentQuestionRequest,
  AgentSecretRequest,
  AgentSelection,
  AgentTask,
  PlanItem,
  QueuedMessage,
  RewindScope,
  RewindSummary,
  WorktreeInfo,
} from "../../agent-core/index.ts";
import { AgentSecretShow, type AgentSecretShowItem } from "../../agent-secret-show/index.ts";
import { AgentPermissions, AgentQuestions, AgentSecrets } from "../../agent-turns/index.ts";
import { AgentJobRequests, AgentActivityDock } from "../modules/jobs/index.ts";
import { AgentRewind, AgentSideQuestion, AgentWorktree } from "../modules/panels/index.ts";
import type { SideQuestion } from "../modules/panels/index.ts";

defineProps<{
  zenMode: boolean;
  editing?: string;
  away: boolean;
  busy: boolean;
  plain: boolean;
  jobs: AgentJobView[];
  hasRequests: boolean;
  permissions: AgentPermission[];
  questions: AgentQuestionRequest[];
  secrets: AgentSecretRequest[];
  secretShows: AgentSecretShowItem[];
  rewinding: { id: string; scope: RewindScope } | null;
  canRewindFiles: (id: string) => boolean;
  rewindPreview?: RewindSummary;
  rewindPreviewError: string;
  rewindResult?: RewindSummary;
  rewindWorking: boolean;
  root: string;
  copy?: { branch: string };
  copyInfo?: WorktreeInfo;
  copyWorking: boolean;
  copyNote: string;
  side: SideQuestion;
  canCompact: boolean;
  compactHintAt: number;
  compactAutoAt: number;
  contextShare: number;
  autoCompactEnabled: boolean;
  chat: string;
  tasks: AgentTask[];
  plan: PlanItem[];
  queue: QueuedMessage[];
  viewingTask?: string;
  projectId: string;
  backend: AgentBackendId;
  selection: AgentSelection;
  canInject: boolean;
}>();
const emit = defineEmits<{
  cancelEdit: [];
  toBottom: [];
  decide: [id: string, allow: boolean, always?: boolean];
  answer: [id: string, answers: Record<string, string[]> | null];
  answerSecret: [id: string, value: string | null];
  dismissSecret: [id: string];
  jobsAnswered: [];
  rewindScope: [scope: RewindScope];
  rewindConfirm: [scope: RewindScope];
  rewindCancel: [];
  worktreeMerge: [];
  worktreeDiscard: [];
  compact: [];
  jobsOpen: [id: string];
  viewTask: [id: string];
  taskInTab: [id: string];
  sendNow: [id: string];
  injectQueue: [id: string];
  removeQueue: [id: string];
}>();
</script>

<template>
  <div class="dock">
    <p v-if="editing && !zenMode" class="edit-hint" role="status">
      Правка сообщения: новое заменит выделенное и всё после него, старый вариант останется версией.
      <button type="button" @click="emit('cancelEdit')">Отмена</button>
    </p>
    <button v-if="away" type="button" class="latest-button" @click="emit('toBottom')">
      <ProjectorIcon name="arrow-down" aria-hidden="true" />К последнему сообщению
    </button>
    <div v-if="hasRequests || secretShows.length" class="requests">
      <AgentPermissions
        :permissions="permissions"
        @decide="(id, allow, always) => emit('decide', id, allow, always)"
      />
      <AgentQuestions
        :requests="questions"
        @answer="(id, answers) => emit('answer', id, answers)"
      />
      <AgentSecrets :requests="secrets" @answer="(id, value) => emit('answerSecret', id, value)" />
      <AgentSecretShow :items="secretShows" @dismiss="(id) => emit('dismissSecret', id)" />
      <AgentJobRequests v-if="!plain" :jobs="jobs" @answered="emit('jobsAnswered')" />
    </div>
    <AgentRewind
      v-if="rewinding && !zenMode"
      :key="rewinding.id"
      :can-files="canRewindFiles(rewinding.id)"
      :preview="rewindPreview"
      :preview-error="rewindPreviewError"
      :working="rewindWorking"
      :result="rewindResult"
      :root="root"
      :initial="rewinding.scope"
      @scope="(scope) => emit('rewindScope', scope)"
      @confirm="(scope) => emit('rewindConfirm', scope)"
      @cancel="emit('rewindCancel')"
    />
    <AgentWorktree
      v-if="copy && !zenMode"
      :branch="copy.branch"
      :info="copyInfo"
      :working="copyWorking || busy"
      :note="copyNote"
      @merge="emit('worktreeMerge')"
      @discard="emit('worktreeDiscard')"
    />
    <AgentSideQuestion v-if="side.state.open && !zenMode" :side="side" />
    <p
      v-if="canCompact && contextShare >= compactHintAt && !busy && !zenMode"
      class="compact-hint"
      :class="{ urgent: autoCompactEnabled && contextShare >= compactAutoAt }"
      role="status"
    >
      <template v-if="autoCompactEnabled && contextShare >= compactAutoAt"
        >Контекст почти заполнен ({{ Math.round(contextShare * 100) }}%): после этого ответа он
        сожмётся сам.</template
      >
      <template v-else>Контекст заполнен на {{ Math.round(contextShare * 100) }}%.</template>
      <button type="button" @click="emit('compact')">Сжать сейчас</button>
    </p>
    <AgentActivityDock
      v-if="!zenMode"
      :jobs="jobs"
      :chat="chat"
      :tasks="tasks"
      :plan="plan"
      :queue="queue"
      :busy="busy"
      :can-inject="canInject"
      :viewing-task="viewingTask"
      :project-id="projectId"
      :backend="backend"
      :selection="selection"
      @open="(id) => emit('jobsOpen', id)"
      @view="(id) => emit('viewTask', id)"
      @tab="(id) => emit('taskInTab', id)"
      @now="(id) => emit('sendNow', id)"
      @inject="(id) => emit('injectQueue', id)"
      @remove="(id) => emit('removeQueue', id)"
    />
  </div>
</template>

<style scoped>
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
</style>
