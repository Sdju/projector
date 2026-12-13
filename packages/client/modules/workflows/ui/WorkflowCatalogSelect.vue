<script setup lang="ts">
import { computed, ref, watchEffect } from "vue";
import { roleDisplayName } from "@ai-projector/core/modules/agent-role/index.ts";
import type { WorkflowInputSchema } from "@ai-projector/core/modules/workflows/index.ts";
import UiControl from "../../../common/ui/UiControl.vue";
import { loadChatRoles } from "../../agent-roles/index.ts";
import { readAgentRouters } from "../../agent-routers/index.ts";
import { clientAgents } from "../../agents-integration/catalog/index.ts";

const props = defineProps<{
  source: NonNullable<WorkflowInputSchema["x-projector-options"]>;
  projectId?: string;
  required: boolean;
}>();
const value = defineModel<string | number | boolean>({ required: true });
const loaded = ref<{ id: string; label: string }[]>([]);
const status = ref("");
const options = computed(() =>
  props.source === "agent"
    ? clientAgents()
        .filter((agent) => !agent.projectId || agent.projectId === props.projectId)
        .map((agent) => ({ id: agent.backend, label: agent.title }))
    : loaded.value,
);
const emptyLabel = computed(() => {
  if (props.required) return "Выберите значение";
  if (props.source === "agent") return "Автоматически";
  return props.source === "chat-role" ? "Без роли" : "По умолчанию";
});

watchEffect(async (onCleanup) => {
  let active = true;
  onCleanup(() => {
    active = false;
  });
  loaded.value = [];
  status.value = "";
  if (props.source === "agent") return;
  status.value = "Загрузка…";
  try {
    const items =
      props.source === "chat-role"
        ? (await loadChatRoles(props.projectId ?? "")).map((role) => ({
            id: role.id,
            label: roleDisplayName(role),
          }))
        : (await readAgentRouters()).routers.map((router) => ({
            id: router.id,
            label: router.name,
          }));
    if (active) {
      loaded.value = items;
      status.value = items.length ? "" : "Нет доступных вариантов";
    }
  } catch {
    if (active) status.value = "Не удалось загрузить список";
  }
});
</script>

<template>
  <UiControl v-model="value" as="select" :required="required">
    <option value="" :disabled="required">{{ emptyLabel }}</option>
    <option v-if="value && !options.some((item) => item.id === value)" :value="value">
      {{ value }} (вне списка)
    </option>
    <option v-for="item in options" :key="item.id" :value="item.id">{{ item.label }}</option>
    <option v-if="status" disabled>{{ status }}</option>
  </UiControl>
</template>
