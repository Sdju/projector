<script setup lang="ts">
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import UiControl from "../../common/ui/UiControl.vue";
import UiPanel from "../../common/ui/UiPanel.vue";
import UiSpinner from "../../common/ui/UiSpinner.vue";
import UiToolbar from "../../common/ui/UiToolbar.vue";
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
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
import { browserProxySession, type BrowserProxySession } from "./proxy-key.ts";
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
type ProxyState = "idle" | "connecting" | "ready" | "error";
type LoadPhase = "idle" | "loading" | "ready" | "error";
interface PageError {
  status?: number;
  message: string;
  url?: string;
}

const SLOW_LOAD_MS = 6000;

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
const proxySession = ref<BrowserProxySession>();
const proxyState = ref<ProxyState>("idle");
const proxyError = ref("");
let proxyAttempt = 0;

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

function connectProxy(force = false) {
  if (!proxyReady) return;
  const attempt = ++proxyAttempt;
  proxyState.value = "connecting";
  proxyError.value = "";
  if (force) proxySession.value = undefined;
  browserProxySession(force).then(
    (value) => {
      if (attempt !== proxyAttempt) return;
      proxySession.value = value;
      proxyState.value = "ready";
    },
    (error: unknown) => {
      if (attempt !== proxyAttempt) return;
      proxyError.value = error instanceof Error ? error.message : "Прокси браузера недоступен";
      proxyState.value = "error";
    },
  );
}

onMounted(() => {
  if (proxyReady) connectProxy();
});

const iframeSrc = computed(() => {
  if (!frameAddress.value) return "";
  if (!viaProxy.value) return frameAddress.value;
  if (!proxySession.value) return "";
  return (
    proxyUrl(
      frameAddress.value,
      proxySuffix(
        proxySession.value.key,
        proxyPrefix.value ? "" : location.port,
        isolatedDevice.value ? device : undefined,
      ),
      proxyPrefix.value,
    ) ?? ""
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

const loadPhase = ref<LoadPhase>("idle");
const frameRevealed = ref(false);
const pageError = ref<PageError | null>(null);
const slowLoading = ref(false);
let slowTimer: ReturnType<typeof setTimeout> | undefined;

function clearSlowTimer() {
  if (slowTimer !== undefined) {
    clearTimeout(slowTimer);
    slowTimer = undefined;
  }
  slowLoading.value = false;
}

function armSlowTimer() {
  clearSlowTimer();
  slowTimer = setTimeout(() => {
    slowTimer = undefined;
    if (loadPhase.value === "loading") slowLoading.value = true;
  }, SLOW_LOAD_MS);
}

onBeforeUnmount(clearSlowTimer);

watch(
  [iframeSrc, loads, sandbox],
  ([nextSrc]) => {
    clearSlowTimer();
    pageError.value = null;
    if (!nextSrc) {
      loadPhase.value = "idle";
      frameRevealed.value = false;
      return;
    }
    loadPhase.value = "loading";
    frameRevealed.value = false;
    armSlowTimer();
  },
  { immediate: true },
);

function onFrameLoad() {
  clearSlowTimer();
  if (pageError.value) {
    loadPhase.value = "error";
    frameRevealed.value = false;
    return;
  }
  loadPhase.value = "ready";
  frameRevealed.value = true;
}

function onFrameError() {
  clearSlowTimer();
  pageError.value = {
    message: "Не удалось загрузить страницу во встроенном браузере",
    url: current.value,
  };
  loadPhase.value = "error";
  frameRevealed.value = false;
}

const isBusy = computed(
  () =>
    !!current.value &&
    ((viaProxy.value && (proxyState.value === "connecting" || proxyState.value === "idle")) ||
      loadPhase.value === "loading"),
);

type StageOverlay =
  | "proxy-connecting"
  | "proxy-error"
  | "proxy-unsupported"
  | "page-error"
  | "page-loading"
  | null;

const stageOverlay = computed<StageOverlay>(() => {
  if (!current.value) return null;
  if (viaProxy.value) {
    if (proxyState.value === "error") return "proxy-error";
    if (proxyState.value !== "ready") return "proxy-connecting";
    if (!iframeSrc.value) return "proxy-unsupported";
  }
  if (pageError.value) return "page-error";
  if (iframeSrc.value && loadPhase.value === "loading" && !frameRevealed.value)
    return "page-loading";
  return null;
});

const proxyConnectingLabel = computed(() =>
  remote ? "Настройка прокси устройства…" : "Настройка прокси…",
);

const pageLoadingLabel = computed(() => {
  if (!viaProxy.value) return "Загрузка страницы…";
  return remote ? "Загрузка через прокси устройства…" : "Загрузка через прокси…";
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
  pageError.value = null;
  emit("navigate", target, "");
}
function step(delta: number) {
  const next = index.value + delta;
  if (next < 0 || next >= history.value.length) return;
  index.value = next;
  address.value = current.value;
  frameAddress.value = current.value;
  title.value = "";
  pageError.value = null;
  emit("navigate", current.value, "");
}
function reload() {
  if (viaProxy.value && proxyState.value === "error") {
    connectProxy(true);
    return;
  }
  pageError.value = null;
  frameAddress.value = current.value;
  loads.value++;
}
function openDirect() {
  proxy.value = "off";
  pageError.value = null;
  frameAddress.value = current.value;
}
watch(proxy, () => {
  pageError.value = null;
  frameAddress.value = current.value;
});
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

// Страница из прокси сообщает свой настоящий адрес, заголовок, фазу загрузки и ошибки прокси.
useEventListener(window, "message", (event: MessageEvent) => {
  if (event.source !== frame.value?.contentWindow) return;
  const data = event.data as {
    projectorBrowser?: boolean;
    event?: unknown;
    url?: unknown;
    title?: unknown;
    error?: { status?: unknown; message?: unknown; url?: unknown };
  };
  if (!data?.projectorBrowser) return;
  if (data.error && typeof data.error.message === "string") {
    clearSlowTimer();
    pageError.value = {
      status: typeof data.error.status === "number" ? data.error.status : undefined,
      message: data.error.message,
      url: typeof data.error.url === "string" ? data.error.url : current.value,
    };
    loadPhase.value = "error";
    frameRevealed.value = false;
    return;
  }
  if (data.event === "loading") {
    pageError.value = null;
    loadPhase.value = "loading";
    armSlowTimer();
    return;
  }
  if (data.event === "interactive" && !pageError.value) {
    frameRevealed.value = true;
  }
  if (data.event === "load") {
    clearSlowTimer();
    if (!pageError.value) {
      loadPhase.value = "ready";
      frameRevealed.value = true;
    }
  }
  if (typeof data.url !== "string") return;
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

const phaseSummary = computed(() => {
  if (!current.value) return "";
  if (stageOverlay.value === "proxy-connecting") return proxyConnectingLabel.value;
  if (stageOverlay.value === "proxy-error") return `Ошибка прокси: ${proxyError.value}`;
  if (stageOverlay.value === "proxy-unsupported") return "Адрес не поддерживается прокси";
  if (pageError.value) {
    const code = pageError.value.status ? ` (HTTP ${pageError.value.status})` : "";
    return `Ошибка загрузки${code}: ${pageError.value.message}`;
  }
  if (loadPhase.value === "loading") return pageLoadingLabel.value;
  return "";
});

useTabReadout(() => ({
  note: "Браузер",
  text: readoutLines(
    current.value ? `Адрес: ${current.value}` : "Адрес не задан",
    title.value && `Заголовок: ${title.value}`,
    current.value && `Режим: ${viaProxy.value ? "через прокси Projector" : "напрямую"}`,
    phaseSummary.value && `Состояние: ${phaseSummary.value}`,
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
        :aria-label="isBusy ? 'Идёт загрузка, повторить' : 'Перезагрузить страницу'"
        :title="isBusy ? 'Повторить загрузку' : 'Перезагрузить страницу'"
        :disabled="!current"
        @click="reload"
      >
        <UiSpinner v-if="isBusy" />
        <ProjectorIcon v-else name="refresh-cw" aria-hidden="true" />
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
    <p v-else-if="current && wantsProxy && !proxyReady" class="note">
      Прокси работает, только когда Projector открыт на этом компьютере (localhost). Страница
      загружается напрямую и откроется, если сайт разрешает встраивание.
    </p>
    <p v-else-if="current && proxy === 'off' && !isLocalBrowserTarget(current)" class="note">
      Напрямую страница откроется, только если сайт разрешает встраивание. Иначе выберите «Авто».
    </p>
    <div class="stage">
      <div v-if="isBusy" class="progress" aria-hidden="true">
        <div class="progress-bar" />
      </div>
      <iframe
        v-if="iframeSrc"
        :key="`${loads}:${iframeSrc}:${sandbox}`"
        ref="frame"
        class="page"
        :src="iframeSrc"
        :title="title || hostname"
        :sandbox="sandbox"
        :referrerpolicy="viaProxy && isolatedDevice ? 'origin' : 'no-referrer'"
        @load="onFrameLoad"
        @error="onFrameError"
      ></iframe>

      <div
        v-if="stageOverlay === 'proxy-connecting'"
        class="overlay"
        role="status"
        aria-live="polite"
      >
        <div class="status-card">
          <UiSpinner class="status-icon" />
          <p class="status-title">{{ proxyConnectingLabel }}</p>
          <p class="status-url">{{ current }}</p>
        </div>
      </div>

      <div
        v-else-if="stageOverlay === 'page-loading'"
        class="overlay"
        role="status"
        aria-live="polite"
      >
        <div class="status-card">
          <UiSpinner class="status-icon" />
          <p class="status-title">{{ pageLoadingLabel }}</p>
          <p class="status-url">{{ current }}</p>
          <template v-if="slowLoading">
            <p class="status-detail">Сайт отвечает долго — можно подождать или повторить запрос.</p>
            <div class="status-actions">
              <UiButton size="sm" type="button" @click="reload">
                <ProjectorIcon name="refresh-cw" aria-hidden="true" /> Повторить
              </UiButton>
              <UiButton v-if="viaProxy && !remote" size="sm" type="button" @click="openDirect">
                Открыть напрямую
              </UiButton>
              <UiButton
                v-if="!standalone"
                size="sm"
                type="button"
                @click="browserCommands.run(openExternalCommand)"
              >
                <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
              </UiButton>
            </div>
          </template>
        </div>
      </div>

      <div v-else-if="stageOverlay === 'proxy-error'" class="overlay" role="alert">
        <div class="status-card is-error">
          <ProjectorIcon name="circle-alert" class="status-icon danger" aria-hidden="true" />
          <p class="status-title">Не удалось настроить прокси</p>
          <p class="status-detail">{{ proxyError }}</p>
          <p class="status-url">{{ current }}</p>
          <div class="status-actions">
            <UiButton size="sm" type="button" @click="connectProxy(true)">
              <ProjectorIcon name="refresh-cw" aria-hidden="true" /> Повторить
            </UiButton>
            <UiButton v-if="!remote" size="sm" type="button" @click="openDirect">
              Открыть напрямую
            </UiButton>
            <UiButton
              v-if="!standalone"
              size="sm"
              type="button"
              @click="browserCommands.run(openExternalCommand)"
            >
              <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
            </UiButton>
          </div>
        </div>
      </div>

      <div v-else-if="stageOverlay === 'proxy-unsupported'" class="overlay" role="alert">
        <div class="status-card is-error">
          <ProjectorIcon name="circle-alert" class="status-icon danger" aria-hidden="true" />
          <p class="status-title">Этот адрес не поддерживается прокси</p>
          <p class="status-detail">
            Прокси поддерживает обычные HTTP/HTTPS-адреса без IPv6-литералов и слишком длинных имён
            хостов.
          </p>
          <p class="status-url">{{ current }}</p>
          <div class="status-actions">
            <UiButton v-if="!remote" size="sm" type="button" @click="openDirect">
              Открыть напрямую
            </UiButton>
            <UiButton
              v-if="!standalone"
              size="sm"
              type="button"
              @click="browserCommands.run(openExternalCommand)"
            >
              <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
            </UiButton>
          </div>
        </div>
      </div>

      <div v-else-if="stageOverlay === 'page-error' && pageError" class="overlay" role="alert">
        <div class="status-card is-error">
          <ProjectorIcon name="circle-alert" class="status-icon danger" aria-hidden="true" />
          <p v-if="pageError.status" class="status-code">HTTP {{ pageError.status }}</p>
          <p class="status-title">Не удалось загрузить страницу</p>
          <p class="status-detail">{{ pageError.message }}</p>
          <p class="status-url">{{ pageError.url || current }}</p>
          <div class="status-actions">
            <UiButton size="sm" type="button" @click="reload">
              <ProjectorIcon name="refresh-cw" aria-hidden="true" /> Повторить
            </UiButton>
            <UiButton v-if="viaProxy && !remote" size="sm" type="button" @click="openDirect">
              Открыть напрямую
            </UiButton>
            <UiButton
              v-if="!standalone"
              size="sm"
              type="button"
              @click="browserCommands.run(openExternalCommand)"
            >
              <ProjectorIcon name="external-link" aria-hidden="true" /> В новой вкладке
            </UiButton>
          </div>
        </div>
      </div>

      <div v-else-if="!current" class="start">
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
  color: var(--err);
}
.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--bg-3);
  display: flex;
}
.progress {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  z-index: 2;
  overflow: hidden;
  pointer-events: none;
  background: transparent;
}
.progress-bar {
  position: absolute;
  inset: 0 auto 0 0;
  width: 35%;
  background: var(--accent);
  animation: browser-progress 1.2s ease-in-out infinite;
}
@keyframes browser-progress {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(385%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .progress-bar {
    width: 100%;
    animation: none;
    opacity: 0.6;
  }
}
.page {
  flex: 1;
  width: 100%;
  height: 100%;
  border: 0;
  background: #fff;
  color-scheme: normal;
}
.overlay {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: var(--bg-3);
  display: grid;
  place-items: center;
  padding: var(--sp-4);
}
.status-card {
  max-width: 460px;
  width: 100%;
  display: grid;
  gap: var(--sp-2);
  justify-items: center;
  text-align: center;
  color: var(--text);
}
.status-icon {
  width: 22px;
  height: 22px;
  color: var(--muted);
}
.status-icon.danger {
  color: var(--err);
}
.status-code {
  margin: 0;
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.status-title {
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 600;
}
.status-detail {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--muted);
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.status-url {
  margin: 0;
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  color: var(--muted);
  overflow-wrap: anywhere;
}
.status-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--sp-2);
  margin-top: var(--sp-2);
}
.start {
  margin: auto;
  display: grid;
  gap: var(--sp-3);
  justify-items: center;
  color: var(--muted);
}
</style>
