import { randomUUID } from "node:crypto";
import {
  failInterruptedChatTurn,
  readRun,
  recordRecentRun,
  removeRun,
  stopRun,
} from "../agent/index.ts";
import { activeBotGroupTurnRecords, updateBotGroupTurn } from "./groups.ts";
import { groupMemberChatKey } from "./group-turn.ts";

const RESTART_MESSAGE = "Выполнение прервано перезапуском сервера";

export async function recoverInterruptedGroupTurnRecords(
  activeTurnIds: ReadonlySet<string>,
  now = Date.now(),
): Promise<number> {
  const leftover = activeBotGroupTurnRecords().filter((turn) => !activeTurnIds.has(turn.id));
  for (const turn of leftover) {
    updateBotGroupTurn(turn.id, {
      status: "error",
      error: RESTART_MESSAGE,
      endedAt: now,
    });
    const agentRecord = turn.runId ? await readRun(turn.runId).catch(() => null) : null;
    if (turn.runId) {
      await stopRun(turn.runId).catch(() => {});
      await removeRun(turn.runId, { force: true }).catch(() => {});
    }
    const chatKey = agentRecord?.chat ?? groupMemberChatKey(turn.groupId, turn.chatId);
    await failInterruptedChatTurn(chatKey, agentRecord?.assistantId, RESTART_MESSAGE).catch(
      () => {},
    );
    if (agentRecord) {
      await recordRecentRun({
        id: turn.runId ?? randomUUID(),
        backend: agentRecord.backend,
        projectId: agentRecord.projectId ?? "",
        chat: agentRecord.chat ?? chatKey,
        topic: agentRecord.message.trim().slice(0, 120),
        status: "error",
        error: RESTART_MESSAGE,
        failure: {
          class: "transport_error",
          message: RESTART_MESSAGE,
          code: "server_restart",
          retryable: true,
        },
        ...(agentRecord.session ? { session: agentRecord.session } : {}),
        ...(agentRecord.cwd ? { cwd: agentRecord.cwd } : {}),
        ...(agentRecord.selection ? { selection: agentRecord.selection } : {}),
        ...(agentRecord.permissionMode ? { permissionMode: agentRecord.permissionMode } : {}),
        startedAt: turn.startedAt ?? turn.createdAt,
        endedAt: now,
      }).catch(() => {});
    }
  }
  return leftover.length;
}
