import { computed, onMounted, watch } from "vue";
import { useIdeCommands } from "../../ide/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import {
  agentCommandHandler,
  agentLabel,
  chatsOf,
  isBuiltinAgent,
  useAgent,
  type AgentBackendId,
} from "../../agent-core/index.ts";
import { useAgentChatTabTitle } from "./chat-titles.ts";
import { useChatReadout } from "../../chat/index.ts";
import { useSecretShows } from "../../agent-secret-show/index.ts";
import {
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";

export interface AgentChatProps {
  projectId: string;
  backend?: AgentBackendId;
  chatId?: string;
  worktree?: string;
  role?: AgentRoleSnapshot;
}

/** Connects the view to the agent session, publishes its title/readout and reacts to availability. */
export function useAgentChatSession(
  props: AgentChatProps,
  emit: (event: "title", title: string) => void,
) {
  const backend = props.backend ?? "projector";
  /** External agents are plain coding agents: no Projector tools, their own approvals. */
  const plain = computed(() => !isBuiltinAgent(backend));
  const agentName = computed(() => agentLabel(backend));
  const unavailable = (backend: string) => !clientAgentByBackend(backend);
  const agentUnavailable = computed(() => unavailable(backend));
  const { api } = useIdeCommands();
  const agent = useAgent(
    props.projectId,
    plain.value ? undefined : agentCommandHandler(api, props.projectId),
    {
      backend: backend,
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
    judgeOverride,
    worktreeInfo,
    mergeCopy,
    discardCopy,
    clear,
    stop,
    decide,
    answer,
    answerSecret,
  } = agent;
  const setFeatureOverrides = (value: Parameters<typeof agent.setFeatureOverrides>[0]) =>
    agent.setFeatureOverrides(value);
  const setJudgeOverride = (value: Parameters<typeof agent.setJudgeOverride>[0]) =>
    agent.setJudgeOverride(value);
  const attach = () => agent.attach();
  const release = () => agent.release();
  const { shows: secretShows, dismiss: dismissSecretShow } = useSecretShows(
    props.projectId,
    () => chatsOf(props.projectId)[0]?.key === chatKey,
  );
  const chatTitleFallback = computed(() =>
    roleSnapshot.value ? roleDisplayName(roleSnapshot.value) : agentName.value,
  );
  useAgentChatTabTitle(emit, props, turns, busy, sessions, chatTitleFallback);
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
  useChatReadout({
    backend: backend,
    agent: agentName.value,
    busy,
    phase,
    error,
    controls,
    turns,
  });
  attach();
  return {
    backend,
    plain,
    agentName,
    unavailable,
    agentUnavailable,
    api,
    agent,
    chatKey,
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
    agentCommands,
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
    release,
    decide,
    answer,
    answerSecret,
    secretShows,
    dismissSecretShow,
    chatTitleFallback,
  };
}
