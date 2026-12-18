<script setup lang="ts">
import { UiButton } from "../../../../ui/UiButton/index.ts";
import { UiHint } from "../../../../ui/UiHint/index.ts";
import { UiInline } from "../../../../ui/UiInline/index.ts";
import { UiSettingsSection } from "../../../../ui/UiSettingsSection/index.ts";
import AgentJudgeFields from "./AgentJudgeFields.vue";
import { useAgentJudgeSettings } from "../model/judge-settings.ts";

const { settings, busy, error, commands } = useAgentJudgeSettings();
const activate = () => commands.scope.activate();
</script>

<template>
  <UiSettingsSection :activate="activate" :error="error">
    <AgentJudgeFields v-model="settings" :disabled="busy" />
    <UiInline>
      <UiButton appearance="solid" :disabled="busy" @click="commands.run('ide.agent.judge.set')"
        >Сохранить</UiButton
      >
    </UiInline>
    <UiHint>
      Судья оценивает действие по шкале от 1 до 5 и объясняет риск в карточке. В обычном режиме
      автоматически разрешаются только действия не выше выбранного балла и с достаточной
      уверенностью, а баллы 4–5 и ошибки Судьи требуют подтверждения. В YOLO-режиме все разрешения
      выдаются автоматически без проверки. Настройку можно переопределить для отдельного чата в меню
      «Ещё».
    </UiHint>
  </UiSettingsSection>
</template>
