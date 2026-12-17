<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { AgentRoleView } from "@ai-projector/core/modules/agent-role/index.ts";
import type { Project } from "@ai-projector/core/modules/project/index.ts";
import UiButton from "../../../common/ui/UiButton.vue";
import UiCard from "../../../common/ui/UiCard.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import type { ClientAgent } from "../../agents-integration/catalog/index.ts";
import type { CreateBotInput } from "../api/bots.ts";

type BotCreateMode = "role" | "standalone";

const props = defineProps<{
  chatRoles: AgentRoleView[];
  agents: ClientAgent[];
  projects: Project[];
  busy: boolean;
  initialRoleId?: string;
}>();
const emit = defineEmits<{ create: [payload: CreateBotInput] }>();

const mode = ref<BotCreateMode>(props.chatRoles.length ? "role" : "standalone");
const name = ref("");
const role = ref(props.initialRoleId ?? "");
const agentBackend = ref("projector");
const projectId = ref("");

const canCreate = computed(() => {
  if (props.busy || !name.value.trim() || !projectId.value) return false;
  return mode.value === "role" ? Boolean(role.value) : Boolean(agentBackend.value);
});

watch(
  () => props.initialRoleId,
  (roleId) => {
    if (!roleId) return;
    mode.value = "role";
    role.value = roleId;
    if (!name.value.trim()) {
      const found = props.chatRoles.find((item) => item.id === roleId);
      if (found) name.value = found.displayName || found.name;
    }
  },
  { immediate: true },
);

watch(
  () => props.chatRoles.length,
  (count) => {
    if (count > 0 && !props.initialRoleId && !name.value.trim()) mode.value = "role";
    if (count === 0) mode.value = "standalone";
  },
);

function submit() {
  if (!canCreate.value) return;
  emit(
    "create",
    mode.value === "role"
      ? { name: name.value, role: role.value, projectId: projectId.value }
      : { name: name.value, agent: agentBackend.value, projectId: projectId.value },
  );
}
</script>

<template>
  <UiCard as="section" appearance="frame" class="bot-create-card">
    <div class="create-mode" role="group" aria-label="Способ создания бота">
      <UiButton
        size="sm"
        :appearance="mode === 'role' ? 'solid' : 'outline'"
        :disabled="!chatRoles.length"
        @click="mode = 'role'"
      >
        Из роли
      </UiButton>
      <UiButton
        size="sm"
        :appearance="mode === 'standalone' ? 'solid' : 'outline'"
        @click="mode = 'standalone'"
      >
        С нуля
      </UiButton>
    </div>
    <UiField v-slot="{ control }" label="название">
      <UiControl v-bind="control" v-model="name" placeholder="Ревьюер" />
    </UiField>
    <UiField v-if="mode === 'role'" v-slot="{ control }" label="chat-роль">
      <UiControl v-bind="control" as="select" v-model="role">
        <option value="" disabled>Выберите роль</option>
        <option v-for="item in chatRoles" :key="item.id" :value="item.id">
          {{ item.displayName || item.name }}
        </option>
      </UiControl>
    </UiField>
    <UiField v-else v-slot="{ control }" label="агент">
      <UiControl v-bind="control" as="select" v-model="agentBackend">
        <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
          {{ agent.title }}
        </option>
      </UiControl>
    </UiField>
    <UiField v-slot="{ control }" label="основной проект">
      <UiControl v-bind="control" as="select" v-model="projectId">
        <option value="" disabled>Выберите проект</option>
        <option v-for="project in projects" :key="project.id" :value="project.id">
          {{ project.name }}
        </option>
      </UiControl>
    </UiField>
    <UiButton
      appearance="solid"
      :disabled="!canCreate"
      data-command="ide.agent.bot.create"
      @click="submit"
    >
      Создать бота
    </UiButton>
  </UiCard>
</template>

<style scoped>
.bot-create-card {
  display: grid;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
  padding: var(--sp-4);
}
.create-mode {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
</style>
