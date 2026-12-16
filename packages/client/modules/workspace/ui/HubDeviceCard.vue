<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import type { HubDevice } from "@ai-projector/core/modules/hub/index.ts";
import type { InboxItem } from "../../agent/index.ts";
import { hubNotifyEnabled } from "../../hub/index.ts";

interface HubWorkItem {
  item: InboxItem;
  href?: string;
  state: string;
  tone: "danger" | "warning" | "success" | "faint";
}

defineProps<{
  device: HubDevice;
  self: boolean;
  href?: string;
  meta: string;
  works: HubWorkItem[];
  showActions: boolean;
  remoteHint: boolean;
}>();
const emit = defineEmits<{
  command: [id: string, args?: unknown];
  openDevice: [event: MouseEvent, device: HubDevice];
  openItem: [event: MouseEvent, item: InboxItem];
}>();
</script>

<template>
  <article class="device" :class="{ offline: !device.online, self }">
    <component
      :is="href ? 'a' : 'div'"
      class="main"
      :href="href"
      :title="
        self
          ? 'Это устройство уже открыто'
          : device.online
            ? `Открыть ${device.name}`
            : 'Устройство не в сети'
      "
      data-command="ide.hub.device.open"
      @click="emit('openDevice', $event, device)"
    >
      <span class="device-icon" aria-hidden="true"><ProjectorIcon name="monitor" /></span>
      <span class="device-text">
        <span class="device-line">
          <strong class="device-name">{{ device.name }}</strong>
          <span v-if="device.name !== device.id" class="device-id">{{ device.id }}</span>
          <span v-if="self" class="self-badge">это устройство</span>
        </span>
        <span class="meta">
          <UiStatusDot :size="6" :tone="device.online ? 'success' : 'muted'" />
          <span>{{ device.online ? "в сети" : "не в сети" }}</span>
          <template v-if="meta">
            <span aria-hidden="true">·</span>
            <span class="meta-tail">{{ meta }}</span>
          </template>
        </span>
      </span>
    </component>
    <div v-if="showActions" class="actions">
      <UiButton
        shape="icon"
        size="sm"
        :title="
          hubNotifyEnabled(device.id)
            ? `Выключить уведомления с ${device.name}`
            : `Включить уведомления с ${device.name}`
        "
        :aria-label="
          hubNotifyEnabled(device.id)
            ? `Выключить уведомления с ${device.name}`
            : `Включить уведомления с ${device.name}`
        "
        data-command="ide.hub.device.notify"
        @click="
          emit('command', 'ide.hub.device.notify', {
            deviceId: device.id,
            enabled: !hubNotifyEnabled(device.id),
          })
        "
      >
        <ProjectorIcon name="bell" v-if="hubNotifyEnabled(device.id)" aria-hidden="true" />
        <ProjectorIcon name="bell-off" v-else aria-hidden="true" />
      </UiButton>
    </div>

    <ul v-if="works.length" class="work" :aria-label="`Работы ${device.name}`">
      <li v-for="work in works" :key="work.item.key">
        <component
          :is="work.href ? 'a' : 'div'"
          class="work-item"
          :href="work.href"
          data-command="ide.hub.item.open"
          :title="`${work.item.projectName} · ${work.item.topic}`"
          @click="emit('openItem', $event, work.item)"
        >
          <span class="work-head">
            <UiStatusDot :size="6" :tone="work.tone" />
            <span class="work-topic">{{ work.item.topic }}</span>
          </span>
          <span class="work-meta">{{ work.item.projectName }} · {{ work.state }}</span>
        </component>
      </li>
    </ul>
    <p v-else-if="remoteHint" class="remote-hint">Работы и переход в проект — в Hub.</p>
  </article>
</template>

<style scoped>
.device {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  min-width: 0;
  border-top: 1px solid var(--line);
}
.main,
.work-item {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  width: 100%;
  min-width: 0;
  border: 0;
  background: none;
  color: var(--text-2);
  font: inherit;
  text-align: left;
  text-decoration: none;
}
.main {
  flex-direction: row;
  align-items: flex-start;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
}
a.main:hover,
a.work-item:hover {
  background: var(--hover);
}
.device-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--sp-5);
  height: var(--sp-5);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-3);
  color: var(--muted);
}
.device.offline .device-icon {
  background: none;
  color: var(--faint);
}
.device.offline .device-name {
  color: var(--text-2);
}
.device.offline .meta {
  color: var(--faint);
}
.device-text {
  display: grid;
  flex: 1;
  gap: 3px;
  min-width: 0;
}
.device-line,
.work-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
.device-name {
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.device-id {
  min-width: 0;
  overflow: hidden;
  color: var(--faint);
  font: var(--fs-2xs) var(--mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-badge {
  flex: none;
  padding: 0 var(--sp-1);
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.5;
}
.meta {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  min-width: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  white-space: nowrap;
}
.meta-tail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.actions {
  display: flex;
  gap: 2px;
  padding: var(--sp-1) var(--sp-2) 0 0;
}
.work,
.remote-hint {
  grid-column: 1 / -1;
}
.work {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1px;
  margin: 0 0 var(--sp-1) calc(var(--sp-3) + 11px);
  padding: var(--sp-1) 0 var(--sp-1) var(--sp-2);
  border-left: 1px solid var(--line);
  list-style: none;
}
.work-item {
  padding: var(--sp-1) var(--sp-2) var(--sp-1) 0;
  border-radius: 0 var(--r-sm) var(--r-sm) 0;
}
.work-topic {
  min-width: 0;
  overflow: hidden;
  color: var(--text-2);
  font-size: var(--fs-2xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.work-meta {
  padding-left: calc(6px + var(--sp-2));
  overflow: hidden;
  color: var(--faint);
  font-size: var(--fs-2xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.remote-hint {
  margin: 0;
  padding: 0 var(--sp-3) var(--sp-2) calc(var(--sp-3) + var(--sp-2) + var(--sp-5));
  color: var(--faint);
  font-size: var(--fs-2xs);
  line-height: 1.45;
}
.device-icon svg {
  width: 15px;
  height: 15px;
}
</style>
