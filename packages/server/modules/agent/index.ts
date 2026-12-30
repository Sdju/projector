// The generic core of the chat agents: the backend contract, the registry the backends join, the
// runs that outlive a request, the bridges that ask the user, and the chat history. Nothing here
// names a concrete agent; each agent module (`../acp`, `../claude-code`, ...) registers itself.
export {
  registerAgentBackend,
  unregisterAgentBackend,
  agentCatalogRevision,
  listAgentBackends,
  isAgentBackend,
  agentNeedsClientHistory,
  agentRoutingTelemetry,
  agentGlobalControls,
  agentIsBuiltin,
  resolveAgentBackend,
  isHostedAgent,
  isAgentAvailable,
  assertAgentRunnable,
  agentUsageProvider,
  agentUsageWindowPolicy,
} from "./registry.ts";
export { stopPluginAgents, stopUnavailableHostedAgents } from "./plugin-lifecycle.ts";
export type { AgentBackendSummary } from "./registry.ts";
export {
  agentCapabilities,
  agentCommands,
  agentControls,
  agentMcpServers,
  agentSessions,
  loadAgentSession,
  rewindAgentFiles,
  runAgent,
  updateAgentSession,
  deleteAgentSession,
} from "./registry.ts";
export type {
  AgentBackend,
  AgentBackendId,
  AgentCapabilities,
  AgentCommand,
  AgentEmitter,
  AgentEventName,
  AgentPermissionMode,
  AgentRunHandle,
  AgentRunOptions,
  AgentTerminal,
  AgentUsageCommandProvider,
  AgentUsageProvider,
  McpServerInfo,
  MessagePart,
  RewindResult,
} from "./backend.ts";
export { selectionFrom, SESSION_LIST_LIMIT } from "./controls.ts";
export type {
  AgentControl,
  AgentControlCategory,
  AgentControlOption,
  AgentSelection,
  AgentSessionInfo,
  AgentSessionPart,
  AgentSessionTurn,
} from "./controls.ts";
export { createReplay } from "./replay.ts";
export { injectMessage, registerInjector } from "./injection.ts";
export { agentEnv, assertHostProject, attachedImages, promptWithHistory } from "./agent-host.ts";
export { attachHosted, startHosted } from "./hosted-process.ts";
export { driveRun, isRunDriven, joinRun, type RunPending, type RunViewer } from "./run-hub.ts";
export { handleAgentRun } from "./run-request.ts";
export {
  registerRunCommandOverlay,
  runCommandOverlay,
  withCommandOverlay,
  type CommandOverlay,
} from "./run-commands.ts";
export { approveAgentMcpCommand, registerAgentMcpApproval } from "./mcp-approval.ts";
export { runHostedAgent } from "./hosted-run.ts";
export { runHostedRunner } from "./hosted-runner.ts";
export {
  cancelRun,
  createRun,
  listLiveRuns,
  hasLiveSession,
  pruneRuns,
  readRun,
  reconcileStaleRuns,
  rememberSession,
  removeRun,
  rememberHost,
  runDirectory,
  schedulePrune,
  stopRun,
  waitRunExit,
  trackRun,
  type AgentRunRecord,
  type LiveRun,
} from "./agent-runs.ts";
export {
  clearRecentRunForChat,
  listRecentRuns,
  RECENT_RUN_TTL_MS,
  recordRecentRun,
  setRecentRunResume,
  type RecentRun,
} from "./recent-runs.ts";
export {
  abortChatResume,
  dueResume,
  prepareChatResume,
  startChatResume,
  sweepChatResumes,
} from "./chat-resume.ts";
export { runsChanged } from "./change-events.ts";
export {
  completeCommandRequest,
  createApprovalBridge,
  createCommandBridge,
  createQuestionBridge,
  createSecretBridge,
  relayRequest,
  unrelayRequests,
  type AgentQuestion,
  type ApprovalAnswer,
  type ApprovalRequest,
  type CommandRequest,
  type QuestionAnswer,
  type QuestionRequest,
  type SecretDestination,
  type SecretRequest,
} from "./command-bridge.ts";
export {
  projectDirectory,
  pushSecretToPage,
  runSecretScript,
  SECRET_SHOW_LIMITS,
  SecretScriptError,
  type SecretShowPush,
  type SecretShowRequest,
  type SecretShowResult,
} from "./secret-show.ts";
export { readAttachment, saveAttachment } from "./attachments.ts";
export {
  configureAgentUsageLimits,
  errorEventData,
  failureFromAcp,
  failureFromClaudeResult,
  failureFromError,
  failureFromEvent,
  failureRetryable,
  makeFailure,
  QUOTA_RESET_MAX_AGE_MS,
  quotaResetFromUsage,
  supplementFailureQuotaReset,
  type AgentUsageLimitsReader,
} from "./failure.ts";
export { historyMeta, readAgentHistory, writeAgentHistory } from "./history.ts";
export { moveProjectChat } from "./history-move.ts";
export {
  failInterruptedChatTurn,
  runHeadlessChatTurn,
  type HeadlessChatTurnInput,
  type HeadlessChatTurnResult,
} from "./chat-turn.ts";
export {
  isHarnessOnly,
  lostBackgroundAgents,
  sanitizeHarnessTurns,
  withoutHarness,
} from "./harness-turns.ts";
export { readAgentUsage, type AgentUsageRecord } from "./usage-history.ts";
export {
  continuationRevision,
  chatMetaOf,
  chatTitle,
  closeHistoryStore,
  deleteHistory,
  readChatFeatures,
  type ChatIndex,
} from "./history-store.ts";
export { readChatJudge } from "./judge-store.ts";
export { readChatQueue } from "./queue-store.ts";
export { readChatRole } from "./role-store.ts";
export {
  forgetChat,
  readRecentChats,
  removeChatsWithSession,
  type RecentChat,
} from "./recent-chats.ts";
export {
  archiveLiveChat,
  listArchivedChats,
  openArchivedChat,
  removeArchivedChat,
  renameArchivedChat,
} from "./chat-archive.ts";
export {
  unresolvedPaths,
  type MergePolicy,
  type MergeResult,
  type MergeInput,
} from "./worktree-merge.ts";
export {
  worktreeDiff,
  createWorktree,
  forkWorktree,
  mergeWorktree,
  projectWorktreeScope,
  removeWorktree,
  worktreeCwd,
  worktreeStatus,
  type AgentWorktree,
} from "./worktrees.ts";
export {
  answerJob,
  isFinished,
  launchProjectJob,
  listJobs,
  onJobFinished,
  readJob,
  recoverJobs,
  removeJob,
  startJob,
  stopJob,
  waitForJob,
  type AgentJob,
  type AgentJobStatus,
  type JobAnswer,
  type JobPending,
  type JobSummary,
  type JournalEntry,
  type StartJobInput,
} from "./jobs.ts";
export {
  inventory as worktreeInventory,
  manageCopy,
  assertCopyAvailable,
} from "./worktree-inventory.ts";
export { canvasRequestPending } from "./jobs-live.ts";
export {
  clearCanvasJobs,
  holdJobWorktree,
  forkJob,
  retryJob,
  settleJobWorktree,
} from "./jobs-worktree.ts";
export { followUpJob } from "./jobs-followup.ts";
export {
  canChatContinueJobs,
  continueJobChat,
  jobContinuationPrompt,
  jobContinuationTitle,
  shouldContinueJobChat,
  startJobContinuation,
  stopJobContinuation,
} from "./jobs-continue.ts";
export { chatChanged } from "./change-events.ts";
export { jobDiff, PATCH_LIMIT, type JobDiff } from "./jobs-diff.ts";
export { trackEventStream, detachEventStream, bindAgentEventStreams } from "./event-streams.ts";
export { partsFrom, requestFrom } from "./request.ts";
export { sideRequestFrom, type SideRequest, type SideExchange } from "./side-request.ts";
export { lensRequestFrom, type LensRequest } from "./lens-request.ts";
export { chatImage } from "./chat-images.ts";
