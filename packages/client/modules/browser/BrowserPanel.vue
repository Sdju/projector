<script setup lang="ts">
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import UiControl from "../../common/ui/UiControl.vue";
import UiPanel from "../../common/ui/UiPanel.vue";
import UiToolbar from "../../common/ui/UiToolbar.vue";
import { computed, onMounted, ref, useId, watch } from "vue";
import { useEventListener } from "@vueuse/core";
import UiButton from "../../common/ui/UiButton.vue";
import { readoutLines, useTabReadout } from "../../common/utilities/tab-readout.ts";
import { useCommandScope } from "../../common/utilities/commands.ts";
import { openExternalLink } from "../../common/utilities/open-external-link.ts";
import {
  isLocalBrowserTarget,
  normalizeBrowserInput,
  proxyAvailableFor,
  proxySuffix,
  proxyUrl,
} from "@ai-projector/core/modules/browser/index.ts";
import { browserProxySession } from "./proxy-key.ts";
import { deviceApiPrefix, deviceBase } from "../../common/utilities/device-url.ts";
import { useProjects } from "../project/index.ts";

const props = defineProps<{ projectId?: string; url?: string; standalone?: boolean }>();
const emit = defineEmits<{ navigate: [url: string, title: string] }>();

function httpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    return;
  }
}

type ProxyMode = "auto" | "on" | "off";
const initialUrl = httpUrl(props.url ?? "");
const history = ref<string[]>(initialUrl ? [initialUrl] : []);
const index = ref(initialUrl ? 0 : -1);
const current = computed(() => history.value[index.value] ?? "");
const address = ref(current.value);
const frameAddress = ref(current.value);
const title = ref("");
const proxy = ref<ProxyMode>(props.standalone ? "on" : "auto");
const loads = ref(0);
const frame = ref<HTMLIFrameElement>();
const problem = ref("");

const { projects } = useProjects();
const devUrl = computed(
  () => projects.value.find((item) => item.id === props.projectId)?.runtime?.url ?? "",
);

const device = deviceBase().split("/").at(-1);
const remote = !!device;
const proxySession = ref<Awaited<ReturnType<typeof browserProxySession>>>();
const isolatedDevice = computed(
  () =>
    remote &&
    location.protocol === "http:" &&
    proxyAvailableFor(location.hostname) &&
    proxySession.value?.isolatedOrigin === true,
);
const proxyPrefix = computed(() =>
  remote && !isolatedDevice.value ? `${deviceApiPrefix()}/browser/proxy` : "",
);
const wantsProxy = computed(() =>
  proxy.value === "auto" ? remote || !isLocalBrowserTarget(current.value) : proxy.value === "on",
);
// В Hub localhost и LAN разрешаются на выбранном устройстве, поэтому нужен его прокси.
const proxyReady = remote || proxyAvailableFor(location.hostname);
const viaProxy = computed(() => wantsProxy.value && proxyReady);
const proxyError = ref("");
onMounted(() => {
  if (proxyReady)
    browserProxySession().then(
      (value) => (proxySession.value = value),
      (error: Error) => (proxyError.value = error.message),
    );
});
const src = computed(() => {
  if (!frameAddress.value) return "about:blank";
  if (!viaProxy.value) return frameAddress.value;
  if (!proxySession.value) return "about:blank";
  return (
    proxyUrl(
      frameAddress.value,
      proxySuffix(
        proxySession.value.key,
        proxyPrefix.value ? "" : location.port,
        isolatedDevice.value ? device : undefined,
      ),
      proxyPrefix.value,
    ) ?? "about:blank"
  );
});
/**
 * Локальный прокси живёт на своём origin (`*.proxy.localhost`). Device-scoped прокси разделяет
 * origin с Hub, поэтому остаётся в opaque sandbox и не получает доступ к его хранилищу и API.
 */
const sandbox = computed(() => {
  const base = "allow-scripts allow-forms allow-popups allow-modals";
  if (viaProxy.value) return proxyPrefix.value ? base : `${base} allow-same-origin`;
  try {
    return new URL(current.value).origin === location.origin ? base : `${base} allow-same-origin`;
  } catch {
    return base;
  }
});

function go(raw: string, replace = false) {
  problem.value = "";
  let target: string;
  try {
    target = normalizeBrowserInput(raw);
  } catch {
    problem.value = "Некорректный адрес";
    return;
  }
  if (!target) return;
  if (target === current.value) {
    reload();
    return;
  }
  if (replace && index.value >= 0) history.value[index.value] = target;
  else {
    history.value = [...history.value.slice(0, index.value + 1), target];
    index.value = history.value.length - 1;
  }
  address.value = target;
  frameAddress.value = target;
  title.value = "";
  emit("navigate", target, "");
}
function step(delta: number) {
  const next = index.value + delta;
  if (next < 0 || next >= history.value.length) return;
  index.value = next;
  address.value = current.value;
  frameAddress.value = current.value;
  title.value = "";
  emit("navigate", current.value, "");
}
function reload() {
  frameAddress.value = current.value;
  loads.value++;
}
watch(proxy, () => (frameAddress.value = current.value));
watch(current, (value) => {
  if (!props.standalone) return;
  const hash = value ? `#${new URLSearchParams({ url: value })}` : "";
  if (location.hash !== hash)
    window.history.replaceState(
      window.history.state,
      "",
      `${location.pathname}${location.search}${hash}`,
    );
});

// Страница из прокси сообщает свой настоящий адрес и заголовок: переходы по ссылкам попадают в историю.
useEventListener(window, "message", (event: MessageEvent) => {
  if (event.source !== frame.value?.contentWindow) return;
  const data = event.data as { projectorBrowser?: boolean; url?: unknown; title?: unknown };
  if (!data?.projectorBrowser || typeof data.url !== "string") return;
  const url = httpUrl(data.url);
  if (!url) return;
  if (url !== current.value) {
    history.value = [...history.value.slice(0, index.value + 1), url];
    index.value = history.value.length - 1;
    address.value = url;
  }
  const next = typeof data.title === "string" ? data.title.slice(0, 200) : "";
  if (next !== title.value) {
    title.value = next;
    emit("navigate", url, next);
  }
});

// Команда IDE (`ide.workbench.browser.navigate`) меняет адрес вкладки снаружи.
watch(
  () => props.url,
  (value) => {
    if (value && value !== current.value) go(value);
  },
);
const openExternalCommand = "ide.workbench.browser.openExternal";
const openExternalTitle = "Открыть в отдельной вкладке браузера";
const browserCommands = useCommandScope(`browser:${useId()}`, () => ({
  surface: "browser",
  projectId: props.projectId ?? null,
}));
if (!props.standalone) {
  browserCommands.scope.registerCommand({
    id: openExternalCommand,
    title: openExternalTitle,
    description: "Открывает текущий адрес в новой вкладке браузера с сохранением режима прокси.",
    enabled: () => !!current.value,
    run: () => {
      if (viaProxy.value) {
        // Сам сайт остаётся в sandbox-iframe, когда его прокси делит origin с Projector.
        const fragment = new URLSearchParams({ url: current.value });
        openExternalLink(`${deviceBase()}/browser#${fragment}`);
      } else {
        openExternalLink(current.value);
      }
    },
  });
}

useTabReadout(() => ({
  note: "Браузер",
  text: readoutLines(
    current.value ? `Адрес: ${current.value}` : "Адрес не задан",
    title.value && `Заголовок: ${title.value}`,
    current.value && `Режим: ${viaProxy.value ? "через прокси Projector" : "напрямую"}`,
    proxyError.value && `Ошибка прокси: ${proxyError.value}`,
    devUrl.value && `Dev-сервер проекта: ${devUrl.value}`,
  ),
}));
const hostname = computed(() => {
  try {
    return new URL(current.value).host;
  } catch {
    return "";
  }
});
</script>

<template>
  <UiPanel class="browser" aria-label="Браузер">
    <UiToolbar as="form" class="bar" @submit.prevent="go(address)">
      <UiButton
        shape="icon"
        size="sm"
        type="button"
        aria-label="Назад"
        title="Назад"
        :disabled="index <= 0"
        @click="step(-1)"
      >
        <ProjectorIcon name="arrow-left" aria-hidden="true" />
      </UiButton>
      <UiButton
        shape="icon"
        size="sm"
        type="button"
        aria-label="Вперёд"
        title="Вперёд"
        :disabled="index >= history.length - 1"
        @click="step(1)"
      >
        <ProjectorIcon name="arrow-right" aria-hidden="true" />
      </UiButton>
      <UiButton
        shape="icon"
        size="sm"
        type="button"
        aria-label="Перезагрузить страницу"
        title="Перезагрузить страницу"
        :disabled="!current"
        @click="reload"
      >
        <ProjectorIcon name="refresh-cw" aria-hidden="true" />
      </UiButton>
      <UiControl
        v-model="address"
        class="address"
        type="text"
        spellcheck="false"
        autocomplete="off"
        aria-label="Адрес страницы"
        placeholder="Адрес, localhost:3000 или поисковый запрос"
        @focus="($event.target as HTMLInputElement).select()"
      />
      <UiButton
        v-if="devUrl"
        size="sm"
        type="button"
        title="Открыть dev-сервер проекта"
        @click="go(devUrl)"
      >
        <ProjectorIcon name="server" aria-hidden="true" /> Dev-сервер
      </UiButton>
      <UiControl
        as="select"
        v-model="proxy"
        aria-label="Режим загрузки"
        title="Как загружать страницу"
      >
        <option value="auto">Авто</option>
        <option value="on">Через прокси</option>
        <option value="off">Напрямую</option>
      </UiControl>
      <UiButton
        v-if="!standalone"
        shape="icon"
        size="sm"
        type="button"
        :aria-label="openExternalTitle"
        :title="openExternalTitle"
        :disabled="!current"
        @click="browserCommands.run(openExternalCommand)"
      >
        <ProjectorIcon name="external-link" aria-hidden="true" />
      </UiButton>
    </UiToolbar>
    <p v-if="problem" class="note error" role="alert">{{ problem }}</p>
    <p v-else-if="proxyError" class="note error" role="alert">{{ proxyError }}</p>
    <p
      v-else-if="current && viaProxy && proxySession && src === 'about:blank'"
      class="note error"
      role="alert"
    >
      Этот адрес не поддерживается прокси.
    </p>
    <p v-else-if="current && wantsProxy && !proxyReady" class="note">
      Прокси работает, только когда Projector открыт на этом компьютере (localhost). Страница
      загружается напрямую и откроется, если сайт разрешает встраивание.
    </p>
    <p v-else-if="current && proxy === 'off' && !isLocalBrowserTarget(current)" class="note">
      Напрямую страница откроется, только если сайт разрешает встраивание. Иначе выберите «Авто».
    </p>
    <div class="stage">
      <iframe
        v-if="current"
        :key="`${loads}:${src}:${sandbox}`"
        ref="frame"
        class="page"
        :src="src"
        :title="title || hostname"
        :sandbox="sandbox"
        :referrerpolicy="viaProxy && isolatedDevice ? 'origin' : 'no-referrer'"
      ></iframe>
      <div v-else class="start">
        <p>Введите адрес сайта или dev-сервера проекта.</p>
        <UiButton v-if="devUrl" size="sm" @click="go(devUrl)">
          <ProjectorIcon name="server" aria-hidden="true" /> {{ devUrl }}
        </UiButton>
      </div>
    </div>
  </UiPanel>
</template>

<style scoped>
.address {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
  font-size: var(--fs-xs);
}
.bar select {
  width: auto;
  font-size: var(--fs-xs);
}
.note {
  margin: 0;
  padding: var(--sp-1) var(--sp-3);
  font-size: var(--fs-xs);
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}
.note.error {
  color: inherit;
}
.stage {
  flex: 1;
  min-height: 0;
  background: var(--bg-3);
  display: flex;
}
.page {
  flex: 1;
  width: 100%;
  height: 100%;
  border: 0;
  background: #fff;
  color-scheme: normal;
}
.start {
  margin: auto;
  display: grid;
  gap: var(--sp-3);
  justify-items: center;
  color: var(--muted);
}
</style>
