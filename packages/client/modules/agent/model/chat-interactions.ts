import { computed, nextTick, type Ref } from "vue";
import { previousUser } from "../lib/previous-user.ts";
import { useAutoCompact } from "./use-auto-compact.ts";
import { useAgentLens } from "../../chat/index.ts";
import { useRewindPanel, useWorktreePanel } from "../modules/panels/index.ts";
import { selectedProviderOption, shownPlan } from "../../agent-core/index.ts";
import type { useAgentChatSession } from "./chat-session.ts";

/** Chat-level panels and actions: worktree copy, rewind, editing, retry and compaction. */
export function useChatInteractions(options: {
  session: ReturnType<typeof useAgentChatSession>;
  contextShare: Ref<number>;
  toBottom: () => Promise<void>;
  focusComposer: () => void;
}) {
  const { backend, agent } = options.session;
  const {
    turns,
    busy,
    phase,
    queue,
    controls,
    selection,
    editing,
    error,
    capabilities,
    send,
    edit,
    retry,
    canRewindFiles,
    rewindFiles,
    worktreeInfo,
    mergeCopy,
    discardCopy,
  } = agent;
  const { copy, copyInfo, copyWorking, copyNote, endCopy } = useWorktreePanel(turns, busy, {
    worktreeInfo,
    mergeCopy,
    discardCopy,
  });
  // While a message is being edited, the turns its replacement will cut off are shown faded.
  const editFrom = computed(() =>
    editing.value ? turns.value.findIndex((turn) => turn.id === editing.value) : -1,
  );
  const plan = computed(() => shownPlan(turns.value, backend));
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
  } = useRewindPanel({
    rewindFiles,
    edit,
    focus: options.focusComposer,
  });
  const precedingUser = (id: string) => previousUser(turns.value, id);
  const canRevert = (id: string) => canRewindFiles(precedingUser(id));
  async function editMessage(id: string) {
    edit(id);
    await nextTick();
    options.focusComposer();
  }
  async function retryMessage(id: string) {
    void options.toBottom();
    await retry(id);
  }
  const autoCompactEnabled = computed(
    () => selectedProviderOption(controls.value)?.backgroundAllowed !== false,
  );
  const { compact } = useAutoCompact({
    busy,
    capabilities,
    contextShare: options.contextShare,
    autoEnabled: () => autoCompactEnabled.value,
    queue,
    turns,
    error,
    send: (text, sendOptions) => send(text, undefined, sendOptions),
    toBottom: options.toBottom,
  });
  return {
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
  };
}
