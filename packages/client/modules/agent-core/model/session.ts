import { chatRequests } from "./chat-requests.ts";
import { AUTOMATIC_COMPACTION } from "@ai-projector/core/modules/agent-compaction/index.ts";
import { newId } from "../../../common/utilities/new-id.ts";
import { computed, reactive } from "vue";
import { useProjects } from "../../project/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import { cancelAgentRun, loadSessionTurns, streamAgent } from "../api/client.ts";
import { ChatBusy } from "../api/event-stream.ts";
import { addVersion } from "./branches.ts";
import { chatHistory } from "./chat-state.ts";
import { chatKeyOf } from "./chat-key.ts";
import { featureChoice, judgeChoice, useChatView } from "./chat-view.ts";
import { takeDraft } from "./drafts.ts";
import { useChatActions } from "./chat-actions.ts";
import {
  notifyAnswer,
  notifyPermission,
  notifyQuestion,
  requestNotifications,
} from "../lib/notify.ts";
import { chatPresence, createState, loads, releases, sessions } from "./chat-state.ts";
import { loadHistory } from "./load-history.ts";
import { recoverTurn } from "./lost-answer.ts";
import { isBuiltinAgent } from "./modes.ts";
import { resolveRejoinRun, streamOrRecoverAnswer } from "./run-turn.ts";
import { createStreamSaver } from "./stream-save.ts";
import { watchChat } from "./chat-sync.ts";
import { saveChat } from "./save-chat.ts";
import { useExternalAgent } from "./external.ts";
import { applyAgentEvent, closeAnswer } from "./turn-events.ts";
import { composeMessageParts } from "@ai-projector/core/modules/agent-message/index.ts";
import { hasChips, messageText, normalizeParts } from "../lib/message-parts.ts";
import { announceAgentTurnEnd } from "../lib/turn-end.ts";
import { restoreFormSnapshot } from "./form-reply.ts";
import { userTurnOf } from "./user-turn.ts";
import { applyRoleSnapshot } from "./role-apply.ts";
import { sessionIdOf, tailOf } from "./session-tail.ts";
import type {
  AgentBackendId,
  AgentEvent,
  AgentFormAnswer,
  AgentTurn,
  AgentCommandRequest,
  MessagePart,
} from "./types.ts";
import type { AgentRoleSnapshot } from "@ai-projector/core/modules/agent-role/index.ts";

type SendOptions = {
  queuedId?: string;
  onAnswer?: (answer: string) => void;
  auto?: string;
  autoTitle?: string;
  form?: AgentFormAnswer;
};

export function useAgent(
  projectId = "",
  commands?: (request: AgentCommandRequest) => Promise<unknown>,
  /** External-agent chats are separate conversations: one per `chatId`, no Projector tools. */
  options: {
    backend?: AgentBackendId;
    chatId?: string;
    worktree?: string;
    /** The role captured for a new chat; a saved history may carry its own snapshot. */
    role?: AgentRoleSnapshot;
  } = {},
) {
  const backend = options.backend ?? "projector";
  const initialCopy = !isBuiltinAgent(backend) ? options.worktree : undefined;
  const own = isBuiltinAgent(backend) && !options.chatId;
  const key = own ? projectId : chatKeyOf(backend, projectId, options.chatId ?? "main");
  clearTimeout(releases.get(key));
  releases.delete(key);
  if (!sessions.has(key)) {
    sessions.set(key, createState());
    // A forked chat starts with the question its branch replaced; it was parked before the tab opened.
    const draft = takeDraft(key);
    const created = sessions.get(key)!;
    if (draft) {
      created.draft = draft.text;
      created.draftParts = draft.parts;
    }
  }
  const state = sessions.get(key)!;
  applyRoleSnapshot(state, options.role);
  const historyUrl = `/api/agent/history/${encodeURIComponent(key || "catalog")}`;
  if (!loads.has(key)) loads.set(key, loadHistory(historyUrl, state));
  const ready = loads.get(key)!;
  const persist = () =>
    saveChat(key, historyUrl, state, projectId ? { project: projectId, backend } : undefined);
  // A native session keeps only the text: a saved external chat may still miss its form snapshot.
  if (!own) void ready.then(() => restoreFormSnapshot(state.turns, projectId, persist));
  /** The agent's own transcript still has an answer the page never received. */
  const recover = (turn: AgentTurn | undefined) =>
    recoverTurn(state.turns, turn, (id) => loadSessionTurns(backend, projectId, id), persist);
  const rejoined = new WeakSet<AgentTurn>();
  const catalog = useProjects();
  const { draftParts, draft, busy, loading, error, phase, permissions, questions, secrets } =
    useChatView(state);

  const external = useExternalAgent(state, { backend, projectId, ready, persist, key });
  const actions = useChatActions(state, { backend, projectId, ready, persist, send, stop });
  const { drainQueue, worktreeId } = actions;
  /**
   * Runs one answer on the chat: `start` streams events, which are folded into `assistant`.
   * The agent process outlives the server, so when the stream breaks while the answer is still
   * open (a server restart), the chat rejoins the run and takes the whole answer again.
   */
  async function runTurn(
    assistant: AgentTurn,
    start: (
      onEvent: (event: AgentEvent) => void,
      signal: AbortSignal,
      attach?: string,
    ) => Promise<void>,
    firstAttach?: string,
    onBusy?: () => void,
  ): Promise<boolean> {
    state.busy = true;
    state.phase = "думает";
    state.abort = new AbortController();
    const { signal } = state.abort;
    const streamSave = createStreamSaver(persist);
    const onEvent = (event: AgentEvent) => {
      if (event.event === "question-request")
        notifyQuestion(event.data.questions[0]?.question ?? "");
      if (event.event === "permission-request")
        notifyPermission(event.data.title || event.data.tool);
      if (event.event === "secret-request") notifyQuestion(event.data.label);
      streamSave.event(event, applyAgentEvent(state, assistant, event, catalog.ingest));
      if (["status", "controls", "tool-result"].includes(event.event)) void actions.deliverQueue();
    };
    try {
      const completed = await streamOrRecoverAnswer({
        state,
        assistant,
        key,
        backend,
        start,
        onEvent,
        signal,
        firstAttach,
        recover,
      });
      return (
        completed && !signal.aborted && !state.error && !assistant.failure && !assistant.stopped
      );
    } catch (error) {
      if (!(error instanceof ChatBusy) || !onBusy) throw error;
      state.error = error.message;
      onBusy();
      return false;
    } finally {
      streamSave.stop();
      const stopped = signal.aborted;
      state.abort?.abort();
      // User stop() already dropped `run` and cancelled the process. A remount, HMR or reload
      // only aborts the stream: keep `run` so the next page can attach to the still-working host.
      if (!(stopped && assistant.run)) {
        assistant.run = undefined;
        closeAnswer(state, assistant, Date.now());
      }
      state.busy = false;
      state.phase = "";
      state.permissions = [];
      state.questions = [];
      state.secrets = [];
      void persist();
      if (!stopped) notifyAnswer(assistant.text, !!state.error);
      // The answer is over and its edits are on disk: the workspace rereads Git.
      announceAgentTurnEnd(projectId);
      void drainQueue(stopped && !state.interrupting);
    }
  }

  /** Sends the draft or text; a busy agent receives it at the next supported model boundary. */
  async function send(text?: string, chips?: MessagePart[], options?: SendOptions): Promise<void> {
    await ready;
    if (options?.queuedId && (state.busy || state.queue[0]?.id !== options.queuedId)) return;
    if (!clientAgentByBackend(backend)) {
      state.error = "Агент недоступен";
      return;
    }
    const message = (text ?? state.draft).trim();
    if (!message) return;
    // The chips are the draft's own: a message passed in is plain text.
    const written =
      chips ??
      (text === undefined && messageText(state.draftParts) === state.draft ? state.draftParts : []);
    const content = hasChips(written)
      ? normalizeParts(
          text !== undefined && messageText(written).trim() !== message
            ? composeMessageParts(message, written)
            : written,
        )
      : undefined;
    if (text === undefined) {
      state.draft = "";
      state.draftParts = [];
    }
    if (state.busy) {
      if (options?.onAnswer) throw new Error("Чат занят. Дождитесь завершения ответа.");
      state.queue.push({
        id: newId(),
        text: message,
        parts: content ?? [],
        ...(options?.form ? { form: options.form } : {}),
        ...(options?.auto ? { auto: options.auto, autoTitle: options.autoTitle } : {}),
      });
      void actions.deliverQueue();
      return;
    }
    // The edited message replaces the old one only now that it is really sent.
    if (text === undefined) actions.applyEdit();
    state.error = "";
    void requestNotifications();
    const previousHistory = chatHistory(state.turns, isBuiltinAgent(backend));
    const resume = sessionIdOf(state.turns);
    const branchFrom = tailOf(state.turns);
    const attached = !state.turns.length && !resume ? initialCopy : undefined;
    const copy = worktreeId() ?? attached;
    const isolate = state.isolate && !copy && !resume && !isBuiltinAgent(backend);
    state.isolate = false;
    const userTurn = userTurnOf(message, content, options);
    // The message replaces others that were cut off: they stay as versions of this point.
    if (state.stash?.index === state.turns.length) addVersion(userTurn, state.stash.versions);
    state.stash = undefined;
    state.activeMessage = userTurn.id;
    const assistant = reactive<AgentTurn>({
      id: newId(),
      role: "assistant",
      text: "",
      at: Date.now(),
      tools: [],
    });
    if (attached) assistant.worktree = { id: attached, branch: "projector/" + attached };
    const queued = options?.queuedId ? state.queue.shift() : undefined;
    state.turns.push(userTurn, assistant);
    // Saved now, not only at the end: a reload or restart mid-answer must not lose the question
    // or the native session the next message resumes.
    const saved = persist();
    const completed = await runTurn(
      assistant,
      async (onEvent, signal, attach) => {
        if (!attach) {
          const readyToSend = await saved.catch(() => false);
          if (!readyToSend)
            throw new ChatBusy(
              state.error || "Чат продолжен сервером. Сообщение осталось в очереди.",
            );
        }
        return streamAgent(message, previousHistory, onEvent, signal, {
          projectId: projectId || undefined,
          chat: key,
          sessionId: resume,
          commands,
          backend,
          permissionMode: state.permissionMode,
          selection:
            options?.auto === AUTOMATIC_COMPACTION
              ? { ...state.selection, [AUTOMATIC_COMPACTION]: "true" }
              : state.selection,
          parts: content,
          messageId: userTurn.id,
          assistantId: assistant.id,
          tail: branchFrom,
          features: state.featureOverrides,
          judge: state.judgeOverride,
          role: state.roleSnapshot,
          worktree: copy,
          isolate,
          attach,
          // Kept before any event: a stream that dies at once still leaves a run to rejoin.
          onRun: (id) => {
            assistant.run = id;
            void persist();
          },
        });
      },
      undefined,
      () => {
        state.turns.splice(-2);
        state.queue.unshift(
          queued ?? {
            id: userTurn.id,
            text: message,
            parts: content ?? [],
            form: options?.form,
            auto: options?.auto,
            autoTitle: options?.autoTitle,
          },
        );
        state.preserveQueue = true;
      },
    );
    if (completed) options?.onAnswer?.(assistant.text);
  }

  /**
   * An answer that was still being produced when the page or the server went away: the agent
   * process kept working, so its whole answer is replayed into the same turn.
   */
  async function resumeRun(): Promise<void> {
    await ready;
    const assistant = state.turns.at(-1);
    if (state.busy || assistant?.role !== "assistant") return;
    if (!assistant.run && !rejoined.has(assistant)) {
      const run = await resolveRejoinRun(state.turns, assistant, key, backend);
      if (run) {
        assistant.run = run;
        rejoined.add(assistant);
      }
    }
    if (!assistant.run) return;
    await runTurn(
      assistant,
      (onEvent, signal, attach) =>
        streamAgent("", [], onEvent, signal, {
          projectId: projectId || undefined,
          commands,
          backend,
          attach,
          onRun: (id) => {
            assistant.run = id;
            void persist();
          },
        }),
      assistant.run,
    );
  }
  void resumeRun().then(() => recover(state.turns.at(-1)));

  /** Another page saved this chat (it may have started an answer): take it and rejoin the answer. */
  watchChat(
    key,
    () => state.busy || state.loading,
    async () => {
      await ready;
      await loadHistory(historyUrl, state, true);
      if (!state.busy) await resumeRun();
      if (!state.busy) await recover(state.turns.at(-1));
    },
  );

  /** Stops the answer. Only this cancels an agent process; closing the page just detaches from it. */
  function stop() {
    const assistant = state.turns.at(-1);
    const run = assistant?.run;
    if (assistant && run) {
      assistant.run = undefined;
      void cancelAgentRun(run).catch(() => {});
    }
    state.abort?.abort();
  }
  return {
    key,
    turns: computed(() => state.turns),
    persist,
    loading,
    draft,
    draftParts,
    busy,
    error,
    phase,
    lastEventAt: computed(() => state.lastEventAt),
    permissions,
    questions,
    secrets,
    ...external,
    roleSnapshot: computed(() => state.roleSnapshot),
    capabilities: computed(() => state.capabilities),
    controlsError: computed(() => state.controlsError),
    sessionsLoading: computed(() => state.sessionsLoading),
    sessionsError: computed(() => state.sessionsError),
    commands: computed(() => state.commands),
    send,
    queue: computed(() => state.queue),
    sendQueuedNow: actions.sendQueuedNow,
    injectQueued: actions.injectQueued,
    removeQueued: actions.removeQueued,
    edit: actions.edit,
    cancelEdit: actions.cancelEdit,
    editing: computed(() => state.editing),
    retry: actions.retry,
    showVersion: actions.showVersion,
    canRewindFiles: actions.canRewindFiles,
    rewindFiles: actions.rewindFiles,
    isolate: actions.isolate,
    ...featureChoice(state, () => void ready.then(persist)),
    ...judgeChoice(state, () => void ready.then(persist)),
    worktreeId,
    worktreeInfo: actions.worktreeInfo,
    mergeCopy: actions.mergeCopy,
    discardCopy: actions.discardCopy,
    stop,
    ...chatPresence(key, () => state.abort?.abort()),
    ...chatRequests(state),
  };
}
