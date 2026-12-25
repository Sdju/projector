import { computed, onBeforeUnmount, onMounted, watch } from "vue";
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
import { useSecretShows } from "./secret-shows.ts";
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
  const { shows: secretShows, dismiss: dismissSecretShow } = useSecretShows(
    props.projectId,
    () => chatsOf(props.projectId)[0]?.key === agent.key,
  );
  const chatTitleFallback = computed(() =>
    agent.roleSnapshot.value ? roleDisplayName(agent.roleSnapshot.value) : agentName.value,
  );
  useAgentChatTabTitle(emit, props, agent.turns, agent.busy, agent.sessions, chatTitleFallback);
  onMounted(() => {
    if (agentUnavailable.value) return;
    void agent.loadControls();
    void agent.loadCommands();
  });
  watch(agentUnavailable, (missing) => {
    if (missing) return;
    void agent.loadControls();
    void agent.loadCommands();
  });
  useChatReadout({
    backend: backend,
    agent: agentName.value,
    busy: agent.busy,
    phase: agent.phase,
    error: agent.error,
    controls: agent.controls,
    turns: agent.turns,
  });
  agent.attach();
  onBeforeUnmount(() => agent.release());
  return {
    backend,
    plain,
    agentName,
    unavailable,
    agentUnavailable,
    api,
    agent,
    secretShows,
    dismissSecretShow,
    chatTitleFallback,
  };
}
