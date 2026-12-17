<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import {
  roleDisplayName,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { loadAgentRouters } from "../../agent-routers/index.ts";
import {
  AgentRoleAgentTab,
  AgentRoleProfileTab,
  AgentRolePromptTab,
  AgentRoleResourcesTab,
  adoptRoleDraft,
  createRoleDraft,
  isDraftDirty,
  payloadOfDraft,
  roleResources,
  useAgentRoleSettings,
  type RoleResources,
} from "../../agent-roles/index.ts";
import type { UpdateBotInput } from "../api/bots.ts";

export type BotConfigTab = "profile" | "prompt" | "agent" | "resources";

const props = defineProps<{
  bot: AgentBot;
  tab: BotConfigTab;
  busy: boolean;
}>();
const emit = defineEmits<{ save: [value: UpdateBotInput] }>();

const { agents, controlsFor } = useAgentRoleSettings();
const draft = reactive(createRoleDraft());
const controls = ref<Awaited<ReturnType<typeof controlsFor>>>([]);
const routers = ref<AgentRouter[]>([]);
const resources = ref<RoleResources>({ skills: [], mcp: [] });
const loading = ref(false);
const resourcesLoading = ref(false);
const error = ref("");

function asRoleView(bot: AgentBot): AgentRoleView {
  return {
    id: bot.role.roleId,
    name: bot.name,
    displayName: bot.role.displayName,
    avatar: bot.role.avatar,
    kind: "chat",
    agent: bot.agent,
    routerId: bot.role.routerId,
    selection: bot.role.selection,
    permissionMode: bot.role.permissionMode,
    prompt: bot.role.prompt,
    template: bot.role.template,
    skills: bot.role.skills,
    mcp: bot.role.mcp,
    inherited: false,
  };
}

const currentRoleView = computed(() => asRoleView(props.bot));
const currentAgent = computed(() => agents.value.find((agent) => agent.backend === draft.agent));
const agentAvailable = computed(() => Boolean(currentAgent.value));
const dirty = computed(() => isDraftDirty(draft, currentRoleView.value));
const previewTitle = computed(() =>
  roleDisplayName({
    name: draft.name.trim() || props.bot.name,
    displayName: draft.displayName.trim() || undefined,
  }),
);

function adopt(bot: AgentBot) {
  adoptRoleDraft(draft, asRoleView(bot));
  error.value = "";
}

async function loadControls(agent: string) {
  loading.value = true;
  error.value = "";
  try {
    const choice = await controlsFor(agent);
    if (draft.agent === agent && agentAvailable.value) controls.value = choice;
  } catch (cause) {
    controls.value = [];
    error.value = cause instanceof Error ? cause.message : "Не удалось получить настройки агента";
  } finally {
    loading.value = false;
  }
}

async function loadResources() {
  resourcesLoading.value = true;
  try {
    resources.value = await roleResources();
  } catch {
    resources.value = { skills: [], mcp: [] };
  } finally {
    resourcesLoading.value = false;
  }
}

watch(() => props.bot, adopt, { immediate: true });
watch(
  [() => draft.agent, agentAvailable],
  ([agent, available]) => {
    controls.value = [];
    error.value = "";
    loading.value = false;
    if (available) void loadControls(agent);
  },
  { immediate: true },
);
onMounted(() => {
  void loadResources();
  void loadAgentRouters()
    .then((data) => {
      routers.value = data.routers;
    })
    .catch(() => {});
});

function save() {
  const nextName = draft.name.trim();
  if (!nextName) {
    error.value = "Укажите название бота";
    return;
  }
  const payload = payloadOfDraft(draft);
  emit("save", {
    name: nextName,
    agent: payload.agent || props.bot.agent,
    role: {
      ...(payload.displayName ? { displayName: payload.displayName } : {}),
      ...(payload.avatar ? { avatar: payload.avatar } : {}),
      ...(payload.routerId ? { routerId: payload.routerId } : {}),
      selection: payload.selection ?? {},
      ...(payload.permissionMode ? { permissionMode: payload.permissionMode } : {}),
      ...(payload.prompt ? { prompt: payload.prompt } : {}),
      ...(payload.template ? { template: true } : {}),
      ...(payload.skills !== undefined ? { skills: payload.skills } : {}),
      ...(payload.mcp !== undefined ? { mcp: payload.mcp } : {}),
    },
  });
}

function revert() {
  adopt(props.bot);
}
</script>

<template>
  <UiCard as="section" appearance="frame" class="bot-config-card">
    <AgentRoleProfileTab
      v-if="tab === 'profile'"
      :draft="draft"
      :preview-title="previewTitle"
      :fallback-icon="currentAgent?.icon ?? 'bot'"
      :busy="busy"
    />
    <AgentRolePromptTab v-else-if="tab === 'prompt'" :draft="draft" :busy="busy" />
    <AgentRoleAgentTab
      v-else-if="tab === 'agent'"
      :draft="draft"
      :agents="agents"
      :routers="routers"
      :controls="controls"
      :loading="loading"
      :error="error"
      :busy="busy"
    />
    <AgentRoleResourcesTab
      v-else
      :draft="draft"
      :resources="resources"
      :resources-loading="resourcesLoading"
      :busy="busy"
    />

    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <UiInline justify="normal" class="config-actions">
      <UiButton
        appearance="solid"
        size="sm"
        :busy="busy"
        :disabled="busy || !dirty"
        data-command="ide.agent.bot.update"
        @click="save"
      >
        Сохранить настройки
      </UiButton>
      <UiButton v-if="dirty" appearance="quiet" size="sm" :disabled="busy" @click="revert">
        Отменить
      </UiButton>
    </UiInline>

    <UiHint>
      Изменения профиля, промпта, модели и инструментов применяются к новым ходам Home Chat и
      следующим запускам расписаний бота.
    </UiHint>
  </UiCard>
</template>

<style scoped>
.bot-config-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.config-actions {
  padding-top: var(--sp-1);
}
</style>
