<script setup lang="ts">
import UiControl from "../../../../common/ui/UiControl.vue";
import UiField from "../../../../common/ui/UiField.vue";
import type { OpenAIProviderPublic } from "../../../provider/index.ts";
import { useProviders } from "../../../provider/index.ts";

const props = defineProps<{ provider: OpenAIProviderPublic }>();
const { balanceKeyDrafts, setBalanceKeyDraft } = useProviders();
</script>

<template>
  <UiField v-slot="{ control }" label="management key">
    <UiControl
      v-bind="control"
      aria-label="OpenRouter management key"
      :value="balanceKeyDrafts[props.provider.id] ?? ''"
      type="password"
      autocomplete="off"
      :placeholder="
        props.provider.hasBalanceApiKey ? 'сохранён — введите новый' : 'для просмотра баланса'
      "
      @input="setBalanceKeyDraft(props.provider.id, ($event.target as HTMLInputElement).value)"
    />
  </UiField>
</template>
