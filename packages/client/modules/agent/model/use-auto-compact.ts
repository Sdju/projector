import { watch, type Ref } from "vue";
import { AUTOMATIC_COMPACTION } from "@ai-projector/core/modules/agent-compaction/index.ts";
import type { AgentCapabilities, AgentTurn, QueuedMessage } from "../../agent-core/index.ts";

/**
 * Compacts the chat after an answer once its context is nearly full, unless the user already asked
 * for it. The chat only offers the command when the backend supports compaction.
 */
export function useAutoCompact(options: {
  busy: Ref<boolean>;
  capabilities: Ref<AgentCapabilities>;
  contextShare: Ref<number>;
  autoEnabled: () => boolean;
  queue: Ref<QueuedMessage[]>;
  turns: Ref<AgentTurn[]>;
  error: Ref<string>;
  send: (text: string, options?: { auto: string; autoTitle: string }) => Promise<void>;
  toBottom: () => Promise<void>;
}) {
  watch(options.busy, (working) => {
    const policy = options.capabilities.value.compact;
    if (
      working ||
      !options.autoEnabled() ||
      !policy ||
      options.contextShare.value < policy.autoAt ||
      options.queue.value.length
    )
      return;
    if (options.turns.value.findLast((turn) => turn.role === "user")?.text === policy.command)
      return;
    if (options.error.value) return;
    void compact(true);
  });

  async function compact(automatic = false) {
    await options.toBottom();
    const policy = options.capabilities.value.compact;
    if (!policy) throw new Error("Агент не поддерживает сжатие разговора");
    if (automatic && !options.autoEnabled()) return;
    await options.send(
      policy.command,
      automatic ? { auto: AUTOMATIC_COMPACTION, autoTitle: "Автосжатие истории" } : undefined,
    );
  }

  return { compact: () => compact() };
}
