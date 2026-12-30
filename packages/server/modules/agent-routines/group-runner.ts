import { randomUUID } from "node:crypto";
import {
  BOT_GROUP_LIMITS,
  botAllowsProject,
  resolveBotGroupAudience,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { messageText, mentionText } from "@ai-projector/core/modules/agent-message/index.ts";
import { deleteHistory, partsFrom, stopRun } from "../agent/index.ts";
import { listBots } from "../agent-bots/index.ts";
import { hotState } from "../hot-state/index.ts";
import { recoverInterruptedGroupTurnRecords } from "./group-recovery.ts";
import {
  buildGroupTurnPrompt,
  executeGroupTurn,
  groupMemberChatKey,
  type PrepareAgent,
} from "./group-turn.ts";
import {
  appendBotGroupMessage,
  deleteBotGroupRecord,
  listBotGroupRecords,
  readBotGroupMessage,
  readBotGroupRecord,
  removeBotFromGroupRecord,
  updateBotGroupRecord,
  updateBotGroupTurn,
  type NewGroupTurnInput,
  type UpdateBotGroupInput,
} from "./groups.ts";
import { HttpError } from "../http/index.ts";

export { buildGroupTurnPrompt };

export class BotGroupError extends HttpError {
  declare readonly status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(status, message);
    this.name = "BotGroupError";
  }
}

interface ActiveGroupTurn {
  turnId: string;
  groupId: string;
  botId: string;
  controller: AbortController;
  started: boolean;
  runId?: string;
  promise: Promise<void>;
}

interface GroupRuntime {
  prepare?: PrepareAgent;
  groupQueues: Map<string, Promise<unknown>>;
  memberQueues: Map<string, Promise<unknown>>;
  activeTurns: Map<string, ActiveGroupTurn>;
}

const runtime = hotState<GroupRuntime>("projectorAgentBotGroups", () => ({
  groupQueues: new Map(),
  memberQueues: new Map(),
  activeTurns: new Map(),
}));

export function setBotGroupPrepare(prepare?: PrepareAgent): void {
  runtime.prepare = prepare;
}

function enqueue(
  queues: Map<string, Promise<unknown>>,
  key: string,
  task: () => Promise<void>,
): Promise<void> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  const tracked = next
    .then(
      () => {},
      () => {},
    )
    .finally(() => {
      if (queues.get(key) === tracked) queues.delete(key);
    });
  queues.set(key, tracked);
  return next;
}

function serializeGroup<T>(groupId: string, task: () => Promise<T>): Promise<T> {
  const prev = runtime.groupQueues.get(groupId) ?? Promise.resolve();
  const next = prev.then(task, task);
  const tracked = next
    .then(
      () => {},
      () => {},
    )
    .finally(() => {
      if (runtime.groupQueues.get(groupId) === tracked) runtime.groupQueues.delete(groupId);
    });
  runtime.groupQueues.set(groupId, tracked);
  return next;
}

function deliverGroupTurn(
  groupId: string,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  prepare?: PrepareAgent,
): Promise<void> {
  const controller = new AbortController();
  const entry: ActiveGroupTurn = {
    turnId: turn.id,
    groupId,
    botId: turn.botId,
    controller,
    started: false,
    runId: undefined,
    promise: Promise.resolve(),
  };
  const runTurn = () => {
    if (controller.signal.aborted) return Promise.resolve();
    entry.started = true;
    return executeGroupTurn({
      groupId,
      message,
      turn,
      signal: controller.signal,
      prepare: prepare ?? runtime.prepare,
      onRunId: (runId) => {
        entry.runId = runId;
      },
    });
  };
  const runPromise = enqueue(runtime.memberQueues, `${groupId}:${turn.botId}`, runTurn).finally(
    () => {
      runtime.activeTurns.delete(turn.id);
    },
  );
  entry.promise = runPromise;
  runtime.activeTurns.set(turn.id, entry);
  return runPromise;
}

export interface SendBotGroupMessageInput {
  content?: unknown;
  text: string;
  messageId?: string;
  revision?: number;
  prepare?: PrepareAgent;
}

export async function sendBotGroupMessage(
  groupId: string,
  input: SendBotGroupMessageInput,
): Promise<BotGroupMessage> {
  const rawText = typeof input.text === "string" ? input.text.trim() : "";
  if (!rawText) throw new BotGroupError(400, "Введите сообщение");
  if (rawText.length > BOT_GROUP_LIMITS.message) {
    throw new BotGroupError(400, `Сообщение длиннее ${BOT_GROUP_LIMITS.message} знаков`);
  }

  const content = partsFrom(input.content);
  if (
    input.content !== undefined &&
    (!Array.isArray(input.content) ||
      !content ||
      content.length !== input.content.length ||
      messageText(content).trim() !== rawText)
  ) {
    throw new BotGroupError(400, "Вложения не соответствуют тексту сообщения");
  }
  return serializeGroup(groupId, async () => {
    const messageId = input.messageId?.trim() || randomUUID();
    const existing = readBotGroupMessage(messageId);
    if (existing) {
      if (
        existing.groupId !== groupId ||
        existing.text !== rawText ||
        JSON.stringify(existing.content) !== JSON.stringify(content)
      ) {
        throw new BotGroupError(409, "Ключ запроса уже использован для другого сообщения");
      }
      return existing;
    }

    const group = readBotGroupRecord(groupId);
    if (!group) throw new BotGroupError(404, "Общий чат не найден");
    if (typeof input.revision === "number" && input.revision !== group.revision) {
      throw new BotGroupError(409, "Состав или настройки общего чата изменились перед отправкой");
    }
    if (group.members.length === 0) throw new BotGroupError(400, "В общем чате нет участников");

    const bots = await listBots();
    const audience = resolveBotGroupAudience(
      content ? mentionText(content).trim() : rawText,
      group,
      bots,
    );
    if (!audience.ok) throw new BotGroupError(400, audience.error);

    const byId = new Map(bots.map((bot) => [bot.id, bot]));
    const memberByBot = new Map(group.members.map((member) => [member.botId, member]));
    const turns: NewGroupTurnInput[] = [];

    for (const botId of audience.botIds) {
      const bot = byId.get(botId);
      const member = memberByBot.get(botId);
      if (!bot || !member) continue;
      const turnId = randomUUID();
      if (bot.paused) {
        turns.push({
          id: turnId,
          botId: bot.id,
          botName: bot.name,
          agent: bot.agent,
          chatId: member.chatId,
          status: "error",
          error: "Бот на паузе",
        });
      } else if (!botAllowsProject(bot, group.projectId)) {
        turns.push({
          id: turnId,
          botId: bot.id,
          botName: bot.name,
          agent: bot.agent,
          chatId: member.chatId,
          status: "error",
          error: "Бот не имеет доступа к проекту этого общего чата",
        });
      } else {
        turns.push({
          id: turnId,
          botId: bot.id,
          botName: bot.name,
          agent: bot.agent,
          chatId: member.chatId,
          status: "queued",
        });
      }
    }

    const stored = appendBotGroupMessage({
      id: messageId,
      groupId: group.id,
      author: { kind: "owner" },
      text: rawText,
      content,
      createdAt: Date.now(),
      turns,
    });
    for (const turn of stored.turns) {
      if (turn.status !== "queued") continue;
      void deliverGroupTurn(group.id, stored, turn, input.prepare);
    }
    return stored;
  });
}

async function stopActiveEntries(entries: ActiveGroupTurn[]): Promise<number> {
  if (entries.length === 0) return 0;
  const now = Date.now();
  const running: ActiveGroupTurn[] = [];
  for (const entry of entries) {
    entry.controller.abort();
    if (!entry.started) {
      updateBotGroupTurn(entry.turnId, { status: "stopped", error: null, endedAt: now });
      runtime.activeTurns.delete(entry.turnId);
    } else {
      running.push(entry);
    }
  }
  await Promise.allSettled(
    running.filter((entry) => entry.runId).map((entry) => stopRun(entry.runId!).catch(() => {})),
  );
  await Promise.allSettled(running.map((entry) => entry.promise));
  return entries.length;
}

export async function stopBotGroupTurns(groupId: string, turnId?: string): Promise<number> {
  const matched: ActiveGroupTurn[] = [];
  for (const [id, entry] of runtime.activeTurns.entries()) {
    if (entry.groupId !== groupId) continue;
    if (turnId && id !== turnId) continue;
    matched.push(entry);
  }
  return stopActiveEntries(matched);
}

export async function updateBotGroupWithStop(
  groupId: string,
  patch: UpdateBotGroupInput,
): Promise<BotGroup> {
  return serializeGroup(groupId, async () => {
    const before = readBotGroupRecord(groupId);
    const updated = updateBotGroupRecord(groupId, patch);
    if (before && patch.memberBotIds !== undefined) {
      const kept = new Set(updated.members.map((member) => member.botId));
      const removedMembers = before.members.filter((member) => !kept.has(member.botId));
      if (removedMembers.length > 0) {
        const removedSet = new Set(removedMembers.map((member) => member.botId));
        const toStop = [...runtime.activeTurns.values()].filter(
          (entry) => entry.groupId === groupId && removedSet.has(entry.botId),
        );
        await stopActiveEntries(toStop);
        for (const member of removedMembers) {
          deleteHistory(groupMemberChatKey(groupId, member.chatId));
        }
      }
    }
    return updated;
  });
}

export async function removeBotFromGroupsWithStop(botId: string): Promise<void> {
  const affectedGroupIds = new Set<string>();
  for (const group of listBotGroupRecords()) {
    if (group.members.some((member) => member.botId === botId)) {
      affectedGroupIds.add(group.id);
    }
  }
  for (const entry of runtime.activeTurns.values()) {
    if (entry.botId === botId) affectedGroupIds.add(entry.groupId);
  }
  for (const groupId of affectedGroupIds) {
    await serializeGroup(groupId, async () => {
      const removed = removeBotFromGroupRecord(groupId, botId);
      const toStop = [...runtime.activeTurns.values()].filter(
        (entry) => entry.groupId === groupId && entry.botId === botId,
      );
      await stopActiveEntries(toStop);
      if (removed) deleteHistory(groupMemberChatKey(groupId, removed.chatId));
    });
  }
}

export async function deleteBotGroupWithStop(groupId: string): Promise<boolean> {
  return serializeGroup(groupId, async () => {
    const existing = readBotGroupRecord(groupId);
    await stopBotGroupTurns(groupId);
    const deleted = deleteBotGroupRecord(groupId);
    if (existing) {
      for (const member of existing.members) {
        deleteHistory(groupMemberChatKey(groupId, member.chatId));
      }
    }
    return deleted;
  });
}

export async function waitForGroupTurns(groupId?: string): Promise<void> {
  const pending: Promise<void>[] = [];
  for (const entry of runtime.activeTurns.values()) {
    if (!groupId || entry.groupId === groupId) pending.push(entry.promise);
  }
  await Promise.allSettled(pending);
}

export function recoverInterruptedGroupTurns(now = Date.now()): Promise<number> {
  return recoverInterruptedGroupTurnRecords(new Set(runtime.activeTurns.keys()), now);
}
