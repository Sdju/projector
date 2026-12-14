<script setup lang="ts">
import UiButton from "../../../common/ui/UiButton.vue";
import { computed, onMounted, ref, watch } from "vue";
import { guiAgents, useAgentModes } from "../../agent-core/index.ts";
import {
  AgentPresetsStart,
  chatPresetsOf,
  loadStartPresets,
  type StartPresets,
} from "../../agent-presets/index.ts";
import { RoleAvatar } from "../../agent-roles/index.ts";
import {
  roleDisplayName,
  type AgentRoleSnapshot,
} from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentPresetView } from "@ai-projector/core/modules/agent-preset/index.ts";
const props = withDefaults(
  defineProps<{
    plain?: boolean;
    agentName?: string;
    role?: AgentRoleSnapshot;
    roleName?: string;
    projectId: string;
  }>(),
  {
    plain: false,
    agentName: "Агент",
    role: undefined,
    roleName: undefined,
  },
);
const emit = defineEmits<{
  suggest: [text: string];
  open: [program: string];
  form: [preset: AgentPresetView];
  workflow: [preset: AgentPresetView];
}>();
const { isEnabled } = useAgentModes();
const coders = computed(() => guiAgents().filter((agent) => isEnabled(agent.program)));
const presets = ref<StartPresets["presets"]>([]);
const chatPresets = computed(() => chatPresetsOf(presets.value));
const presetError = ref("");
async function loadPresets() {
  try {
    const loaded = await loadStartPresets(props.projectId);
    presets.value = loaded.presets;
    presetError.value = loaded.projectProblem ?? "";
  } catch (error) {
    presets.value = [];
    presetError.value = error instanceof Error ? error.message : "Пресеты недоступны";
  }
}
onMounted(() => void loadPresets());
watch(
  () => props.projectId,
  () => void loadPresets(),
);
function startPresetForm(preset: AgentPresetView) {
  emit("form", preset);
}
const suggestions = [
  {
    title: "Разобраться в проекте",
    text: "Посмотри структуру проекта и расскажи, где находятся основные части приложения.",
  },
  {
    title: "Посмотреть изменения в Git",
    text: "Посмотри изменения в Git и кратко объясни, что изменилось. Ничего не меняй.",
  },
  {
    title: "Найти команду Projector",
    text: "Какие команды Projector доступны для этого проекта?",
  },
];
</script>

<template>
  <div class="welcome">
    <div v-if="role" class="welcome-role">
      <RoleAvatar :avatar="role.avatar" :name="roleDisplayName(role)" :size="48" />
      <h1>{{ roleDisplayName(role) }}</h1>
      <p class="role">
        <template v-if="role.displayName && role.displayName !== role.name">
          {{ role.name }} · {{ agentName }}
        </template>
        <template v-else>Роль · {{ agentName }}</template>
      </p>
    </div>
    <template v-else>
      <h1>{{ plain ? agentName : "С чего начнём?" }}</h1>
      <p v-if="roleName" class="role">Роль: {{ roleName }}</p>
    </template>
    <p v-if="plain">Работает в папке проекта, как в терминале.</p>
    <p v-if="presetError" class="preset-error">{{ presetError }}</p>
    <AgentPresetsStart
      :presets="chatPresets"
      @suggest="emit('suggest', $event)"
      @form="startPresetForm"
      @workflow="emit('workflow', $event)"
    />
    <div v-if="!plain" class="suggestions">
      <UiButton
        appearance="outline"
        tone="muted"
        shape="pill"
        v-for="suggestion in suggestions"
        :key="suggestion.title"
        type="button"
        @click="emit('suggest', suggestion.text)"
      >
        {{ suggestion.title }}
      </UiButton>
    </div>
    <div v-if="!plain" class="coders">
      <span
        class="coders-label"
        title="Projector может править файлы сам или поручить работу внешнему агенту"
      >
        Внешние агенты
      </span>
      <div class="coders-list">
        <UiButton
          appearance="outline"
          tone="muted"
          shape="pill"
          v-for="agent in coders"
          :key="agent.program"
          type="button"
          @click="emit('open', agent.program)"
        >
          {{ agent.title }}
        </UiButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.welcome {
  max-width: 560px;
  min-height: 100%;
  margin: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  padding: var(--sp-4) 0 var(--sp-6);
  text-align: center;
}
.welcome-role {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
  margin-bottom: var(--sp-2);
}
.welcome-role h1 {
  margin: 0;
}
.welcome-role .role {
  color: var(--muted);
  font-size: var(--fs-xs);
  margin: 0;
}
h1 {
  font-size: var(--fs-md);
  font-weight: 500;
  margin: 0 0 var(--sp-2);
}
.welcome > p {
  color: var(--muted);
  font-size: var(--fs-xs);
  margin: 0;
}
.welcome > p.role {
  color: var(--info);
}
.welcome > p.preset-error {
  margin-top: var(--sp-2);
  color: var(--warn);
}
.suggestions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--sp-2);
  margin-top: var(--sp-2);
}
.coders {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
  margin-top: var(--sp-6);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--line);
  width: 100%;
}
.coders-label {
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.coders-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--sp-1);
}
</style>
