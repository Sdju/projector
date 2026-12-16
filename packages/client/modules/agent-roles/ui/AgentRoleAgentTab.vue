<script setup lang="ts">
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import { computed } from "vue";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import type { ClientAgent } from "../../agents-integration/catalog/index.ts";
import type { RoleControl } from "../model/roles.ts";
import type { RoleDraft } from "../model/role-draft.ts";
import { optionsForControl } from "../model/role-draft.ts";

const props = defineProps<{
  draft: RoleDraft;
  agents: ClientAgent[];
  routers: AgentRouter[];
  controls: RoleControl[];
  loading: boolean;
  error: string;
  busy: boolean;
}>();

const agentAvailable = computed(() =>
  props.agents.some((agent) => agent.backend === props.draft.agent),
);

function chooseAgent(event: Event) {
  const agent = (event.target as HTMLSelectElement).value;
  if (agent === props.draft.agent) return;
  props.draft.agent = agent;
  // Settings of another agent usually have other ids: keep only what exists after loading.
  props.draft.selection = {};
}

function chooseControl(control: RoleControl, event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (value) props.draft.selection = { ...props.draft.selection, [control.id]: value };
  else {
    const next = { ...props.draft.selection };
    delete next[control.id];
    props.draft.selection = next;
  }
}
</script>

<template>
  <UiField v-slot="{ control }" label="роутер (автовыбор агента и модели)">
    <UiControl
      as="select"
      v-bind="control"
      v-model="draft.routerId"
      :disabled="busy"
      data-testid="role-router-select"
    >
      <option value="">Выключен — фиксированный агент</option>
      <option
        v-if="draft.routerId && !routers.some((r) => r.id === draft.routerId)"
        :value="draft.routerId"
      >
        Роутер не найден · {{ draft.routerId }}
      </option>
      <option v-for="router in routers" :key="router.id" :value="router.id">
        {{ router.name }}
      </option>
    </UiControl>
  </UiField>
  <UiHint v-if="draft.routerId">
    При запуске задачи роутер выберет доступного исполнителя. Фиксированный агент используется
    только если роутер отключить.
  </UiHint>
  <UiField v-if="!draft.routerId" v-slot="{ control }" label="агент">
    <UiControl
      as="select"
      v-bind="control"
      :value="draft.agent"
      :disabled="busy"
      @change="chooseAgent"
    >
      <option v-if="!agentAvailable" :value="draft.agent">
        Агент недоступен · {{ draft.agent }}
      </option>
      <option v-for="agent in agents" :key="agent.backend" :value="agent.backend">
        {{ agent.title }}{{ agent.builtin ? " — встроенный" : "" }}
      </option>
    </UiControl>
  </UiField>
  <UiLoader v-if="!draft.routerId && loading" class="note" size="sm"
    >Читаю настройки агента…</UiLoader
  >
  <div v-else-if="!draft.routerId && controls.length" class="two-col">
    <UiField
      v-for="control in controls"
      :key="control.id"
      v-slot="{ control: field }"
      :label="control.name"
    >
      <UiControl
        as="select"
        v-bind="field"
        :value="draft.selection[control.id] ?? ''"
        :disabled="busy"
        @change="chooseControl(control, $event)"
      >
        <option value="">По умолчанию агента</option>
        <option
          v-for="option in optionsForControl(draft, control)"
          :key="option.value"
          :value="option.value"
        >
          {{ option.name }}
        </option>
      </UiControl>
      <template v-if="control.description">
        <span class="control-hint">{{ control.description }}</span>
      </template>
    </UiField>
  </div>
  <p v-else-if="!draft.routerId && !error" class="note">
    У этого агента нет дополнительных настроек: чат начнётся с его умолчаний.
  </p>
</template>

<style scoped>
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: var(--sp-3);
}
.note {
  margin: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.control-hint {
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
</style>
