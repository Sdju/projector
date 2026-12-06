<script setup lang="ts">
import UiScrollArea from "../../../common/ui/UiScrollArea.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiEmpty from "../../../common/ui/UiEmpty.vue";
import UiSidebarHeader from "../../../common/ui/UiSidebarHeader.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import DockerDaemonNotice from "./DockerDaemonNotice.vue";
import { useDockerState } from "../model.ts";
const {
  snapshot,
  error,
  starting,
  commands,
  projectContainers: containers,
  refresh,
  refreshPending,
} = useDockerState();
defineExpose({ refresh, refreshing: refreshPending });
</script>
<template>
  <UiScrollArea class="docker-sidebar" @pointerdown="commands.scope.activate()">
    <UiSidebarHeader
      :title="snapshot?.binding?.name || 'Docker'"
      :count="containers.length || undefined"
    >
      <template #actions>
        <UiButton size="sm" appearance="quiet" @click="commands.run('ide.docker.open')"
          >Открыть</UiButton
        >
      </template>
    </UiSidebarHeader>
    <DockerDaemonNotice
      v-if="error || snapshot?.error"
      :message="error || snapshot?.error || ''"
      :daemon="snapshot?.daemon"
      :starting="starting"
      @start="commands.run('ide.docker.daemon.start')"
    />
    <template v-else-if="snapshot">
      <UiEmpty v-if="!snapshot.enabled">Включите Docker в настройках интеграций.</UiEmpty>
      <UiEmpty v-else-if="!snapshot.binding"
        >Откройте Docker и привяжите Compose к проекту.</UiEmpty
      >
      <UiEmpty v-else-if="!containers.length">Контейнеры ещё не созданы.</UiEmpty>
    </template>
    <button
      v-for="item in containers"
      :key="item.id"
      class="row"
      @click="commands.run('ide.docker.open', { containerId: item.id })"
    >
      <UiStatusDot
        :tone="
          item.state === 'running'
            ? 'success'
            : item.health === 'unhealthy' || (item.state === 'exited' && item.exitCode !== 0)
              ? 'danger'
              : 'faint'
        "
      />
      <span class="name">{{ item.service || item.name }}</span>
      <span class="status"
        >{{ item.health || item.state
        }}{{ item.state === "exited" ? ` · ${item.exitCode}` : "" }}</span
      >
    </button>
  </UiScrollArea>
</template>
<style scoped>
.row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  text-align: left;
  font-size: var(--fs-xs);
}
.row:hover {
  background: var(--hover);
}
.name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.status {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
</style>
