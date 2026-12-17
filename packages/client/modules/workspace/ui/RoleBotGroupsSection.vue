<script setup lang="ts">
import { computed, ref } from "vue";
import {
  groupAllowsProject,
  type AgentBot,
  type BotGroup,
  type BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import {
  agentBotGroupsCatalog,
  applyBotGroups,
  BotGroupForm,
  createBotGroup,
} from "../../agent-bots/index.ts";

const props = defineProps<{
  projectId: string;
  bots: AgentBot[];
  query: string;
  executeCommand?: (id: string, args?: unknown) => Promise<unknown>;
}>();

const emit = defineEmits<{
  open: [groupId: string];
}>();

const creating = ref(false);
const busy = ref(false);
const error = ref("");

const groups = computed(() => {
  const needle = props.query.trim().toLocaleLowerCase();
  return agentBotGroupsCatalog.value.filter(
    (g) =>
      groupAllowsProject(g, props.projectId) &&
      (!needle || g.name.toLocaleLowerCase().includes(needle)),
  );
});

function toggleCreate() {
  creating.value = !creating.value;
  error.value = "";
}

function closeCreate() {
  creating.value = false;
  error.value = "";
}

async function handleCreate(payload: {
  name: string;
  memberBotIds: string[];
  replyMode: BotGroupReplyMode;
}) {
  busy.value = true;
  error.value = "";
  try {
    let created: BotGroup;
    if (props.executeCommand) {
      created = (await props.executeCommand("ide.agent.botGroup.create", {
        name: payload.name,
        members: payload.memberBotIds,
        replyMode: payload.replyMode,
        ...(props.projectId ? { projectId: props.projectId } : { global: true }),
      })) as BotGroup;
    } else {
      const data = await createBotGroup({
        ...payload,
        ...(props.projectId ? { projectId: props.projectId } : {}),
      });
      applyBotGroups(data.groups);
      created = data.group;
    }
    creating.value = false;
    emit("open", created.id);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "Не удалось создать общий чат";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section v-if="groups.length || bots.length" class="bot-groups-section">
    <div class="group-section-head">
      <span class="group-section-label">Общие чаты</span>
      <button
        v-if="bots.length"
        type="button"
        class="group-add-btn"
        title="Создать общий чат ботов"
        aria-label="Создать общий чат ботов"
        @click="toggleCreate"
      >
        <ProjectorIcon name="plus" aria-hidden="true" />
      </button>
    </div>

    <div v-if="creating" class="group-create-box">
      <BotGroupForm
        :bots="bots"
        submit-label="Создать"
        :busy="busy"
        :error="error"
        @submit="handleCreate"
        @cancel="closeCreate"
      />
    </div>

    <button
      v-for="group in groups"
      :key="group.id"
      type="button"
      class="bot-group-row"
      @click="emit('open', group.id)"
    >
      <ProjectorIcon name="messages-square" class="bot-group-icon" aria-hidden="true" />
      <span class="bot-group-name">{{ group.name }}</span>
      <UiBadge tone="neutral">{{ group.members.length }}</UiBadge>
    </button>
  </section>
</template>

<style scoped>
.group-create-box {
  padding: 10px 12px;
  border-radius: var(--r-sm);
  border: 1px solid var(--line);
  background: var(--bg-2);
  margin: 4px 0;
}
.bot-groups-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 8px;
}
.group-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 6px 2px 8px;
}
.group-section-label {
  font-size: var(--fs-2xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
}
.group-add-btn {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  padding: 0;
}
.group-add-btn:hover {
  color: var(--text);
  border-color: var(--line);
  background: var(--bg-2);
}
.bot-group-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--text);
  font-size: var(--fs-xs);
  text-align: left;
  cursor: pointer;
}
.bot-group-row:hover {
  background: var(--bg-2);
  border-color: var(--line);
}
.bot-group-icon {
  color: var(--muted);
  flex-shrink: 0;
}
.bot-group-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
</style>
