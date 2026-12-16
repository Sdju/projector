<script lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { sectionRefreshKey } from "../section-refresh.ts";
</script>

<script setup lang="ts">
import { computed, inject } from "vue";
import UiButton from "../../../common/ui/UiButton.vue";

const host = inject(sectionRefreshKey, null);
const refreshing = computed(() => host?.refreshing.value ?? false);
const command = computed(() => host?.command.value ?? "");
</script>

<template>
  <UiButton
    v-if="host"
    shape="icon"
    size="sm"
    title="Обновить раздел"
    :aria-label="refreshing ? 'Обновление раздела' : 'Обновить раздел'"
    :data-command="command"
    :busy="refreshing"
    @click="host.run()"
  >
    <ProjectorIcon name="rotate-cw" aria-hidden="true" />
  </UiButton>
</template>
