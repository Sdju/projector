<script setup lang="ts">
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import RoleAvatarPicker from "./RoleAvatarPicker.vue";
import { ROLE_LIMITS } from "@ai-projector/core/modules/agent-role/index.ts";
import type { RoleDraft } from "../model/role-draft.ts";

defineProps<{
  draft: RoleDraft;
  previewTitle: string;
  fallbackIcon?: string;
  busy: boolean;
}>();
</script>

<template>
  <div class="two-col">
    <UiField v-slot="{ control }" label="название роли">
      <UiControl
        v-bind="control"
        :value="draft.name"
        :maxlength="ROLE_LIMITS.name"
        :disabled="busy"
        placeholder="Например: Ревьюер кода"
        @input="draft.name = ($event.target as HTMLInputElement).value"
      />
    </UiField>
    <UiField v-slot="{ control }" label="имя в чате (необязательно)">
      <UiControl
        v-bind="control"
        :value="draft.displayName"
        :maxlength="ROLE_LIMITS.displayName"
        :disabled="busy"
        placeholder="Например: Алиса — по умолчанию название роли"
        @input="draft.displayName = ($event.target as HTMLInputElement).value"
      />
    </UiField>
  </div>
  <UiField v-slot="{ control }" label="описание">
    <UiControl
      v-bind="control"
      :value="draft.description"
      :maxlength="ROLE_LIMITS.description"
      :disabled="busy"
      placeholder="Когда выбирать эту роль"
      @input="draft.description = ($event.target as HTMLInputElement).value"
    />
  </UiField>
  <UiField label="аватар">
    <RoleAvatarPicker
      v-model="draft.avatar"
      :name="previewTitle"
      :fallback-icon="fallbackIcon"
      :disabled="busy"
    />
  </UiField>
</template>

<style scoped>
.two-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: var(--sp-3);
}
</style>
