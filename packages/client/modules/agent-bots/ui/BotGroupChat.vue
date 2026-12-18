<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import {
  botAllowsProject,
  isBotGroupTurnActive,
  type AgentBot,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import {
  deleteBotGroup,
  readBotGroupMessages,
  sendBotGroupMessage,
  stopBotGroup,
  updateBotGroup,
} from "../api/groups.ts";
import { agentBotsCatalog, loadBots } from "../model/bots.ts";
import {
  agentBotGroupsCatalog,
  agentBotGroupsLoaded,
  applyBotGroups,
  botGroupSignal,
} from "../model/groups.ts";
import BotGroupComposer from "./BotGroupComposer.vue";
import BotGroupForm from "./BotGroupForm.vue";
import BotGroupHeader from "./BotGroupHeader.vue";
import BotGroupTimeline from "./BotGroupTimeline.vue";

const props = defineProps<{
  groupId: string;
  projectId?: string;
  executeCommand?: (id: string, args?: unknown) => Promise<unknown>;
}>();

const emit = defineEmits<{
  title: [title: string];
  deleted: [groupId: string];
}>();

const group = ref<BotGroup | null>(null);
const messages = ref<BotGroupMessage[]>([]);
const loading = ref(false);
const loadingMore = ref(false);
const hasMore = ref(false);
const sending = ref(false);
const editing = ref(false);
const editBusy = ref(false);
const editError = ref("");
const error = ref("");
const draft = ref("");
const content = ref<BotGroupMessage["content"]>([]);
const timelineRef = ref<InstanceType<typeof BotGroupTimeline> | null>(null);
const composerRef = ref<InstanceType<typeof BotGroupComposer> | null>(null);
const active = ref(true);
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let refreshSeq = 0;
let ownMutationDepth = 0;
let ignoredSignal = 0;

function mergeFreshMessages(fresh: BotGroupMessage[], preserveOlder: boolean) {
  if (preserveOlder && messages.value.length > fresh.length && fresh.length > 0) {
    const oldestFreshSeq = fresh[0].sequence;
    const older = messages.value.filter((item) => item.sequence < oldestFreshSeq);
    messages.value = [...older, ...fresh];
    return true;
  }
  messages.value = fresh;
  return false;
}

const availableBots = computed(() => {
  const scopeProject = group.value ? group.value.projectId : props.projectId;
  return agentBotsCatalog.value.filter((bot) => botAllowsProject(bot, scopeProject));
});

const botsById = computed(() => {
  const map = new Map<string, AgentBot>();
  for (const bot of agentBotsCatalog.value) map.set(bot.id, bot);
  return map;
});

const memberBots = computed(() => {
  if (!group.value) return [] as AgentBot[];
  return group.value.members
    .map((m) => botsById.value.get(m.botId))
    .filter((bot): bot is AgentBot => Boolean(bot));
});

const hasActiveTurns = computed(() =>
  messages.value.some((msg) => msg.turns.some((turn) => isBotGroupTurnActive(turn.status))),
);

function scrollToBottom() {
  timelineRef.value?.scrollToBottom();
}

function stopPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
}

function syncPolling() {
  stopPolling();
  if (active.value && hasActiveTurns.value) {
    pollTimer = setTimeout(() => {
      pollTimer = undefined;
      void refresh(true);
    }, 1000);
  }
}

function appendOrReplaceMessage(message: BotGroupMessage) {
  const index = messages.value.findIndex((item) => item.id === message.id);
  if (index >= 0) {
    const next = [...messages.value];
    next[index] = message;
    messages.value = next;
  } else {
    messages.value = [...messages.value, message];
  }
}

async function refresh(silent = false) {
  const targetGroupId = props.groupId;
  if (!targetGroupId) return;
  const seq = ++refreshSeq;
  if (!silent) loading.value = true;
  try {
    const [data] = await Promise.all([
      readBotGroupMessages(targetGroupId),
      loadBots(!silent).catch(() => [] as AgentBot[]),
    ]);
    if (seq !== refreshSeq || targetGroupId !== props.groupId) return;
    const prevLastSeq = messages.value.at(-1)?.sequence ?? -1;
    group.value = data.group;
    const preserved = mergeFreshMessages(data.messages, silent);
    if (!preserved) hasMore.value = Boolean(data.hasMore);
    const nextLastSeq = messages.value.at(-1)?.sequence ?? -1;
    emit("title", data.group.name);
    if (!silent || nextLastSeq > prevLastSeq) scrollToBottom();
    syncPolling();
  } catch (cause) {
    if (seq !== refreshSeq || targetGroupId !== props.groupId) return;
    const status = (cause as { status?: number } | null)?.status;
    if (status === 404) {
      stopPolling();
      emit("deleted", targetGroupId);
      return;
    }
    if (!silent) {
      error.value = cause instanceof Error ? cause.message : "Не удалось загрузить общий чат";
    }
    syncPolling();
  } finally {
    if (!silent) loading.value = false;
  }
}

async function loadEarlier() {
  const targetGroupId = props.groupId;
  const oldest = messages.value[0];
  if (!targetGroupId || !oldest || loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  try {
    const data = await readBotGroupMessages(targetGroupId, { beforeSequence: oldest.sequence });
    if (targetGroupId !== props.groupId) return;
    const existingIds = new Set(messages.value.map((item) => item.id));
    const older = data.messages.filter((item) => !existingIds.has(item.id));
    messages.value = [...older, ...messages.value];
    hasMore.value = Boolean(data.hasMore);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "Не удалось загрузить более ранние сообщения";
  } finally {
    loadingMore.value = false;
  }
}

async function send() {
  const original = draft.value;
  const originalParts = content.value;
  const text = original.trim();
  if (!text || !group.value || sending.value) return;
  error.value = "";
  sending.value = true;
  ownMutationDepth += 1;
  try {
    const payload = {
      text,
      revision: group.value.revision,
      content: originalParts?.some((part) => part.type !== "text") ? originalParts : undefined,
    };
    const message = props.executeCommand
      ? ((await props.executeCommand("ide.agent.botGroup.send", {
          group: group.value.id,
          ...payload,
        })) as BotGroupMessage)
      : (await sendBotGroupMessage(group.value.id, payload)).message;
    refreshSeq += 1;
    ignoredSignal = botGroupSignal(group.value.id);
    if (draft.value === original && content.value === originalParts) {
      draft.value = "";
      content.value = [];
    }
    appendOrReplaceMessage(message);
    scrollToBottom();
    syncPolling();
  } catch (cause) {
    const status = (cause as { status?: number } | null)?.status;
    error.value = cause instanceof Error ? cause.message : "Не удалось отправить сообщение";
    if (status === 409) void refresh(true);
  } finally {
    ownMutationDepth -= 1;
    sending.value = false;
  }
}

async function stopAll(turnId?: string) {
  if (!group.value) return;
  ownMutationDepth += 1;
  try {
    const data = props.executeCommand
      ? ((await props.executeCommand("ide.agent.botGroup.stop", {
          group: group.value.id,
          ...(turnId ? { turnId } : {}),
        })) as { group: BotGroup; messages: BotGroupMessage[] })
      : await stopBotGroup(group.value.id, turnId);
    refreshSeq += 1;
    ignoredSignal = botGroupSignal(group.value.id);
    group.value = data.group;
    mergeFreshMessages(data.messages, true);
    syncPolling();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось остановить ответы";
  } finally {
    ownMutationDepth -= 1;
  }
}

const errorMessage = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

function setEditing(open: boolean) {
  editing.value = open;
  editError.value = "";
  if (open) void loadBots(true).catch(() => []);
}

async function saveSettings(payload: {
  name: string;
  memberBotIds: string[];
  replyMode: BotGroupReplyMode;
}) {
  if (!group.value) return;
  editBusy.value = true;
  editError.value = "";
  ownMutationDepth += 1;
  try {
    const id = group.value.id;
    const updated = props.executeCommand
      ? ((await props.executeCommand("ide.agent.botGroup.update", {
          group: id,
          name: payload.name,
          members: payload.memberBotIds,
          replyMode: payload.replyMode,
        })) as BotGroup)
      : await updateBotGroup(id, payload).then((data) => {
          applyBotGroups(data.groups);
          return data.group;
        });
    ignoredSignal = botGroupSignal(id);
    group.value = updated;
    emit("title", updated.name);
    editing.value = false;
  } catch (cause) {
    editError.value = errorMessage(cause, "Не удалось обновить общий чат");
  } finally {
    ownMutationDepth -= 1;
    editBusy.value = false;
  }
}

async function removeGroup() {
  if (!group.value) return;
  const ok = await confirmDialog({
    title: `Удалить общий чат «${group.value.name}»?`,
    message: "История комнаты будет удалена; сами боты и их личные Home Chat останутся.",
    confirmLabel: "Удалить",
    tone: "danger",
  });
  if (!ok) return;
  ownMutationDepth += 1;
  try {
    const id = group.value.id;
    if (props.executeCommand)
      await props.executeCommand("ide.agent.botGroup.delete", { group: id });
    else applyBotGroups((await deleteBotGroup(id)).groups);
    ignoredSignal = botGroupSignal(id);
    emit("deleted", id);
  } catch (cause) {
    error.value = errorMessage(cause, "Не удалось удалить общий чат");
  } finally {
    ownMutationDepth -= 1;
  }
}

function mentionBot(name: string) {
  const spacer = draft.value && !draft.value.endsWith(" ") ? " " : "";
  const suffix = `${spacer}@${name} `;
  if (content.value?.length) content.value = [...content.value, { type: "text", text: suffix }];
  draft.value += suffix;
  composerRef.value?.focus();
}

watch(
  () => props.groupId,
  () => {
    editing.value = false;
    editError.value = "";
    error.value = "";
    hasMore.value = false;
    void refresh();
  },
);

watch(
  () => botGroupSignal(props.groupId),
  (seq, prev) => {
    if (!seq || seq === prev || seq === ignoredSignal) return;
    if (ownMutationDepth > 0) return;
    const stillExists = agentBotGroupsCatalog.value.some((item) => item.id === props.groupId);
    if (agentBotGroupsLoaded.value && !stillExists) {
      emit("deleted", props.groupId);
      return;
    }
    if (active.value) void refresh(true);
  },
);

onMounted(() => {
  active.value = true;
  void refresh();
});
onActivated(() => {
  active.value = true;
  void refresh(true);
});
onDeactivated(() => {
  active.value = false;
  stopPolling();
});
onBeforeUnmount(() => {
  active.value = false;
  stopPolling();
});
</script>

<template>
  <div class="group-chat">
    <BotGroupHeader
      :group="group"
      :member-bots="memberBots"
      :has-active-turns="hasActiveTurns"
      @mention="mentionBot"
      @stop-all="stopAll()"
      @toggle-settings="setEditing(!editing)"
      @remove="removeGroup"
    />

    <div v-if="editing && group" class="settings-drawer">
      <BotGroupForm
        :bots="availableBots"
        :initial="group"
        submit-label="Сохранить"
        :busy="editBusy"
        :error="editError"
        @submit="saveSettings"
        @cancel="setEditing(false)"
      />
    </div>

    <BotGroupTimeline
      ref="timelineRef"
      :messages="messages"
      :bots-by-id="botsById"
      :loading="loading"
      :has-more="hasMore"
      :loading-more="loadingMore"
      :project-id="group?.projectId || projectId"
      @stop="stopAll"
      @load-more="loadEarlier"
    />

    <BotGroupComposer
      ref="composerRef"
      v-model="draft"
      v-model:parts="content"
      :group="group"
      :member-bots="memberBots"
      :project-id="group?.projectId || projectId"
      :disabled="sending"
      :error="error"
      @send="send"
      @dismiss="error = ''"
      @fail="error = $event"
    />
  </div>
</template>

<style scoped>
.group-chat {
  --chat-width: 680px;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  background: var(--theme-panel-background, var(--bg));
  container-type: inline-size;
}
.settings-drawer {
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--line);
  background: var(--bg-2);
}
</style>
