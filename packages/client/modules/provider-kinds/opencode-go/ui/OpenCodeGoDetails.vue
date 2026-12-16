<script setup lang="ts">
import { OPENCODE_GO_CONSOLE_URL } from "@ai-projector/core/modules/providers/opencode-go/index.ts";
import UiHint from "../../../../common/ui/UiHint.vue";
import type { OpenAIProviderPublic } from "../../../provider/index.ts";

defineProps<{ provider: OpenAIProviderPublic }>();
</script>

<template>
  <UiHint>
    <span v-if="provider.hasApiKey">Ключ сохранён в хранилище секретов Projector. </span>
    Ключ — из консоли OpenCode (личный или service account). Адрес API зафиксирован. Это не агент
    OpenCode CLI: чат идёт напрямую в Go. Кошелёк здесь не показывается, только окна подписки.
    <a :href="OPENCODE_GO_CONSOLE_URL" target="_blank" rel="noreferrer">Документация Go</a>
  </UiHint>
</template>
