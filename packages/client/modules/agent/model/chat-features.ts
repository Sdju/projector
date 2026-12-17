import { computed } from "vue";
import { agentCommandHandler } from "../../agent-core/index.ts";
import { chatUsageByTurn } from "./chat-usage.ts";
import { useChatBranch } from "./chat-branch.ts";
import { useChatJobs } from "../modules/jobs/index.ts";
import { useChatTaskView } from "../../agent-turns/index.ts";
import { useSideQuestion } from "../modules/panels/index.ts";
import { openAgentChat } from "./open-agent.ts";
import type { useAgentChatSession, AgentChatProps } from "./chat-session.ts";
import type { ChatUsage } from "../../agent-core/index.ts";

/** Side features of one chat: jobs, usage, side questions, branches and subagent tasks. */
export function useChatFeatures(
  props: AgentChatProps,
  session: ReturnType<typeof useAgentChatSession>,
) {
  const {
    plain,
    backend,
    api,
    chatKey,
    turns,
    busy,
    error,
    phase,
    lastEventAt,
    permissions,
    questions,
    secrets,
    queue,
    selection,
    capabilities,
    roleSnapshot,
    agentCommands,
    recent,
    send,
  } = session;
  const jobsState = useChatJobs({
    projectId: props.projectId,
    chat: chatKey,
    continueJobs: () => !plain.value,
    send: (text, options) => send(text, undefined, options),
    permissions,
    questions,
    secrets,
  });
  let shownUsage: Map<string, ChatUsage> | undefined;
  const chatUsage = computed(() => (shownUsage = chatUsageByTurn(turns.value, shownUsage)));
  const latestContext = computed(() => turns.value.findLast((turn) => turn.context)?.context);
  const side = useSideQuestion({
    chat: chatKey,
    projectId: props.projectId,
    backend: backend,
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
    backend: backend,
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
  return {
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
  };
}
