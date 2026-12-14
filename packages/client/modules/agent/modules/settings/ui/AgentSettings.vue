<script setup lang="ts">
import UiButton from "../../../../../common/ui/UiButton.vue";
import UiHint from "../../../../../common/ui/UiHint.vue";
import UiInline from "../../../../../common/ui/UiInline.vue";
import UiSettingsGroup from "../../../../../common/ui/UiSettingsGroup.vue";
import UiStack from "../../../../../common/ui/UiStack.vue";
import { computed } from "vue";
import { clientAgents } from "../../../../agents-integration/catalog/index.ts";
import { AgentFeatureDefaults } from "../../../../agent-features/index.ts";
import AgentIntegrationsSettings from "./AgentIntegrationsSettings.vue";
import AgentLaunchSettings from "./AgentLaunchSettings.vue";
import AgentModeSettings from "./AgentModeSettings.vue";

/** One page per agent; the navigation opens it with the backend id. */
const props = defineProps<{ agentId?: string }>();
const emit = defineEmits<{ open: [id: string | undefined] }>();
const agent = computed(() => clientAgents().find((item) => item.backend === props.agentId));
</script>

<template>
  <UiStack as="section" :gap="4">
    <template v-if="!agent">
      <UiHint>
        У каждого адаптера своя страница: включение, режим сессий и возможности собраны в одном
        месте. Выберите агента слева или кнопкой ниже.
      </UiHint>
      <UiInline wrap :gap="2">
        <UiButton
          v-for="item in clientAgents()"
          :key="item.backend"
          :title="item.caption"
          @click="emit('open', item.backend)"
          >{{ item.title }}</UiButton
        >
      </UiInline>
    </template>

    <template v-else>
      <UiSettingsGroup
        v-if="agent.builtin"
        icon="info"
        title="Встроенный агент"
        hint="Встроенный агент Projector нельзя отключить, и у него нет терминального режима. Его возможности для новых чатов — ниже; остальные настройки Projector остаются отдельными разделами."
      />

      <UiSettingsGroup v-else icon="puzzle" title="Интеграция">
        <AgentIntegrationsSettings :agent-id="agent.backend" />
      </UiSettingsGroup>

      <UiSettingsGroup
        v-if="!agent.builtin && agent.launch"
        icon="terminal"
        title="Запуск"
        hint="Команда, аргументы и окружение процесса агента на этой машине."
      >
        <AgentLaunchSettings :key="agent.backend" :agent-id="agent.backend" />
      </UiSettingsGroup>

      <UiSettingsGroup
        v-if="!agent.builtin"
        icon="messages-square"
        title="Сессии"
        hint="В каком виде открываются новые сессии агента."
      >
        <AgentModeSettings :agent-id="agent.backend" />
      </UiSettingsGroup>

      <UiSettingsGroup
        v-if="agent.settings"
        icon="sliders-horizontal"
        :title="agent.settingsTitle ?? 'Настройка'"
      >
        <component :is="agent.settings" />
      </UiSettingsGroup>

      <UiSettingsGroup
        icon="sparkles"
        title="Возможности"
        hint="Что агент умеет в новых чатах: виджеты, формы, команды IDE и MCP."
      >
        <AgentFeatureDefaults :agent="agent.backend" />
      </UiSettingsGroup>
    </template>
  </UiStack>
</template>
