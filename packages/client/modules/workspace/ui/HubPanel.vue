<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import UiButton from "../../../common/ui/UiButton.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import { UiSidebarHeader } from "../../sidebar/index.ts";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { deviceBase } from "../../../common/utilities/device-url.ts";
import { requestNotifications } from "../../agent-core/index.ts";
import { useAgentInbox } from "../../agent/index.ts";
import { setHubNotifyEnabled } from "../../hub/index.ts";
import type { HubDevice } from "@ai-projector/core/modules/hub/index.ts";
import {
  hubActivityText,
  hubCountsText,
  hubDeviceCounts,
  hubDeviceItems,
  hubItemState,
  sortHubDevices,
} from "../lib/hub-panel.ts";
import HubDeviceCard from "./HubDeviceCard.vue";

const router = useRouter();
const { items, hub, error, loading, refresh, href, markRead, isAttention, isUnread } =
  useAgentInbox();
const current = computed(() => deviceBase().split("/")[2] ?? "");
const self = computed(() => current.value || hub.value.deviceId || "");
const isHubPage = computed(() => !!current.value && !hub.value.local);
const hubUrl = computed(() => hub.value.url ?? "");
const userRefreshing = ref(false);
const permission = ref(
  typeof Notification === "undefined" ? "unsupported" : Notification.permission,
);
const commands = useCommandScope(`hub-panel:${deviceBase() || "local"}`, () => ({
  surface: "hub-panel",
  devices: hub.value.devices.length,
  online: hub.value.online ?? true,
}));

const devices = computed(() => sortHubDevices(hub.value.devices, self.value));
const online = computed(() => devices.value.filter((device) => device.online).length);
const setupNeeded = computed(() => !current.value && hub.value.enabled !== true);
const summary = computed(() => {
  if (isHubPage.value) {
    const noun = online.value === 1 ? "устройство" : online.value < 5 ? "устройства" : "устройств";
    return `${online.value} ${noun} в сети`;
  }
  if (!hub.value.enabled) return "не подключён";
  if (!hub.value.online) return hub.value.error || "ожидает подключения";
  return `подключён · ${online.value} в сети`;
});
const updated = computed(() =>
  loading.value
    ? "читаю устройства…"
    : hub.value.devices.length
      ? ""
      : setupNeeded.value
        ? "Настройки → Hub"
        : "Список устройств пуст",
);

const isSelf = (device: HubDevice) => device.id === self.value;
const deviceItems = (device: HubDevice) =>
  hubDeviceItems(items.value, device, self.value, !!current.value);
const activeItems = (device: HubDevice) =>
  deviceItems(device)
    .filter((item) => item.category === "working" || isAttention(item) || isUnread(item))
    .slice(0, 3);
const itemState = (item: (typeof items.value)[number]) => hubItemState(item);
/** Work is nested under a machine: only live or failing rows get a bright dot. */
const itemTone = (item: (typeof items.value)[number]): "danger" | "warning" | "success" | "faint" =>
  item.status === "error"
    ? "danger"
    : isAttention(item)
      ? "warning"
      : item.category === "working"
        ? "success"
        : "faint";
/** The muted tail of a machine line: activity and counts, never its own presence. */
const metaText = (device: HubDevice) =>
  [
    hubActivityText(hub.value.activity[device.id]),
    hubCountsText(hubDeviceCounts(deviceItems(device))),
  ]
    .filter(Boolean)
    .join(" · ");

const deviceRows = computed(() =>
  devices.value.map((device) => {
    const self = isSelf(device);
    const works = activeItems(device).map((item) => ({
      item,
      href: href(item),
      state: itemState(item),
      tone: itemTone(item),
    }));
    return {
      device,
      self,
      href: deviceHref(device),
      meta: metaText(device),
      works,
      showActions: (!!current.value || !!hub.value.relay) && !self,
      remoteHint: !self && device.online && !current.value && !hub.value.relay,
    };
  }),
);

async function reload(): Promise<void> {
  if (userRefreshing.value) return;
  userRefreshing.value = true;
  try {
    await refresh();
  } finally {
    userRefreshing.value = false;
  }
}
defineExpose({
  refresh: reload,
  refreshing: computed(() => loading.value || userRefreshing.value),
});

function deviceFrom(value: unknown): HubDevice {
  const deviceId = commandArgs(value).deviceId;
  const device = hub.value.devices.find((item) => item.id === deviceId);
  if (!device) throw new Error("Устройство Hub не найдено");
  return device;
}
function deviceHref(device: HubDevice): string | undefined {
  if (isSelf(device) || !device.online) return undefined;
  if (hub.value.local && current.value && device.id === hub.value.deviceId) return "/";
  const path = `/devices/${device.id}/`;
  if (current.value || hub.value.relay) return path;
  return hubUrl.value ? new URL(path, hubUrl.value).href : undefined;
}

function followDevice(event: MouseEvent, device: HubDevice): void {
  if (!deviceHref(device) || modifiedClick(event)) return;
  event.preventDefault();
  void commands.run("ide.hub.device.open", { deviceId: device.id });
}

function openHub(): void {
  if (isHubPage.value) {
    location.assign("/");
    return;
  }
  if (!hubUrl.value) throw new Error("Hub не подключён");
  window.open(hubUrl.value, "_blank", "noopener,noreferrer");
}
async function allowNotifications(): Promise<void> {
  await requestNotifications();
  permission.value = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}
function modifiedClick(event: MouseEvent): boolean {
  return event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
}

function followItem(event: MouseEvent, item: (typeof items.value)[number]): void {
  if (!href(item) || modifiedClick(event)) return;
  event.preventDefault();
  void commands.run("ide.hub.item.open", { key: item.key });
}

commands.scope.registerCommand({
  id: "ide.hub.item.open",
  title: "Открыть работу Hub",
  description: "Открывает беседу или задание из панели Hub по ключу работы.",
  arguments: { key: "string: ключ работы" },
  run: (value) => {
    const item = items.value.find((entry) => entry.key === commandArgs(value).key);
    const link = item && href(item);
    if (!item || !link) throw new Error("Работа Hub недоступна");
    markRead(item);
    if (item.sourceId === current.value) return router.push(link.slice(deviceBase().length));
    location.assign(link);
  },
});
commands.scope.registerCommand({
  id: "ide.hub.devices.refresh",
  title: "Обновить устройства Hub",
  description:
    "Перечитывает устройства активного Hub и их работы. На локальной странице список приходит от подключённого туннеля.",
  run: reload,
});
commands.scope.registerCommand({
  id: "ide.hub.device.open",
  title: "Открыть устройство Hub",
  description: "Открывает список проектов выбранного устройства.",
  arguments: { deviceId: "string: id подключённого устройства" },
  enabled: () => devices.value.some((device) => device.online && !isSelf(device)),
  run: (value) => {
    const device = deviceFrom(value);
    if (isSelf(device)) throw new Error("Это устройство уже открыто");
    const link = deviceHref(device);
    if (!link) throw new Error("Устройство недоступно");
    if (link.startsWith("/")) location.assign(link);
    else window.open(link, "_blank", "noopener,noreferrer");
  },
});
commands.scope.registerCommand({
  id: "ide.hub.device.notify",
  title: "Уведомления устройства Hub",
  description:
    "Включает или выключает браузерные уведомления о работах другой машины. Собственное устройство не отключается.",
  arguments: {
    deviceId: "string: id подключённого устройства",
    enabled: "boolean: показывать уведомления с этого устройства",
  },
  run: (value) => {
    const args = commandArgs(value);
    const device = deviceFrom(value);
    if (isSelf(device)) throw new Error("Уведомления собственного устройства не отключаются");
    if (typeof args.enabled !== "boolean") throw new Error("enabled должен быть boolean");
    setHubNotifyEnabled(device.id, args.enabled);
  },
});
commands.scope.registerCommand({
  id: "ide.hub.notifications.allow",
  title: "Включить уведомления Hub",
  description:
    "Просит браузер показывать уведомления о работах других устройств, пока страница Projector скрыта.",
  enabled: () => permission.value === "default",
  run: allowNotifications,
});
commands.scope.registerCommand({
  id: "ide.hub.open",
  title: "Открыть Hub",
  description:
    "Открывает интерфейс Hub в новой вкладке. На странице Hub возвращает к списку устройств.",
  enabled: () => isHubPage.value || !!hubUrl.value,
  run: openHub,
});
</script>

<template>
  <div
    class="hub-panel"
    @focusin="commands.scope.activate()"
    @pointerdown="commands.scope.activate()"
    @keydown="commands.keydown"
  >
    <UiSidebarHeader title="Hub" :count="online || undefined" />
    <div class="status-bar">
      <p class="status">
        <UiStatusDot
          :tone="hub.online === false || setupNeeded ? 'muted' : online ? 'success' : 'warning'"
        />
        <span>{{ summary }}</span>
      </p>
      <p v-if="updated" class="updated">{{ updated }}</p>
    </div>

    <UiMessage v-if="error" tone="danger" size="xs" role="alert" class="message">
      {{ error }}
    </UiMessage>

    <UiHint v-if="setupNeeded" class="setup">
      Hub не подключён. Укажите адрес, id устройства и токен в
      <RouterLink to="/settings">настройках</RouterLink>, чтобы видеть другие машины.
    </UiHint>

    <div v-if="devices.length" class="devices" aria-label="Устройства Hub">
      <HubDeviceCard
        v-for="row in deviceRows"
        :key="row.device.id"
        :device="row.device"
        :self="row.self"
        :href="row.href"
        :meta="row.meta"
        :works="row.works"
        :show-actions="row.showActions"
        :remote-hint="row.remoteHint"
        @command="(id, args) => commands.run(id, args)"
        @open-device="followDevice"
        @open-item="followItem"
      />
    </div>

    <UiHint v-else-if="!loading && !setupNeeded" class="empty">
      Других устройств нет. Подключите машину к Hub или дождитесь её появления.
    </UiHint>

    <footer class="foot">
      <UiHint v-if="permission === 'default'" class="permission">
        Уведомления выключены.
        <UiButton size="sm" data-command="ide.hub.notifications.allow" @click="allowNotifications"
          >Включить</UiButton
        >
      </UiHint>
      <UiHint v-else-if="permission === 'denied'" class="permission">
        Уведомления запрещены в настройках браузера.
      </UiHint>
      <button
        v-if="isHubPage || hubUrl"
        type="button"
        class="link"
        data-command="ide.hub.open"
        @click="openHub"
      >
        <ProjectorIcon name="external-link" aria-hidden="true" />
        {{ isHubPage ? "К списку устройств" : "Открыть Hub" }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.hub-panel {
  display: grid;
  align-content: start;
  min-width: 0;
  padding-bottom: var(--sp-3);
  color: var(--text);
  font-size: var(--fs-xs);
}
.status-bar {
  display: grid;
  gap: 2px;
  min-width: 0;
  padding: var(--sp-2) var(--sp-3);
}
.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.updated {
  margin: 0;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.message,
.setup,
.permission {
  margin: var(--sp-2) var(--sp-3) 0;
}
.permission {
  font-size: var(--fs-2xs);
}
.empty {
  margin: 0;
  padding: var(--sp-2) var(--sp-3);
  color: var(--faint);
  line-height: 1.45;
}
.devices {
  display: grid;
  min-width: 0;
}
.foot {
  display: grid;
  min-width: 0;
}
.link {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-3);
  border: 0;
  border-top: 1px solid var(--line);
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: var(--fs-2xs);
  text-align: left;
  cursor: pointer;
}
.link:hover {
  background: var(--hover);
  color: var(--text);
}
.hub-panel :deep(svg) {
  width: 13px;
  height: 13px;
}
</style>
