<script setup lang="ts">
import UiPanel from "../../common/ui/UiPanel.vue";
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { useEventListener } from "@vueuse/core";
import { readoutLines, useTabReadout } from "../../common/utilities/tab-readout.ts";
import { useCommandScope } from "../../common/utilities/commands.ts";
import { openExternalLink } from "../../common/utilities/open-external-link.ts";
import {
  isLocalBrowserTarget,
  normalizeBrowserInput,
} from "@ai-projector/core/modules/browser/index.ts";
import { deviceBase } from "../../common/utilities/device-url.ts";
import { useProjects } from "../project/index.ts";
import { useBrowserProxy } from "./model/browser-proxy.ts";
import type { LoadPhase, PageError, StageOverlay } from "./model/browser-types.ts";
import BrowserOverlay from "./ui/BrowserOverlay.vue";
import BrowserToolbar from "./ui/BrowserToolbar.vue";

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

const SLOW_LOAD_MS = 6000;

const initialUrl = httpUrl(props.url ?? "");
const history = ref<string[]>(initialUrl ? [initialUrl] : []);
const index = ref(initialUrl ? 0 : -1);
const current = computed(() => history.value[index.value] ?? "");
const address = ref(current.value);
const frameAddress = ref(current.value);
const title = ref("");
const loads = ref(0);
const frame = ref<HTMLIFrameElement>();
const problem = ref("");

const { projects } = useProjects();
const devUrl = computed(
  () => projects.value.find((item) => item.id === props.projectId)?.runtime?.url ?? "",
);

const {
  proxy,
  remote,
  proxyState,
  proxyError,
  wantsProxy,
  proxyReady,
  viaProxy,
  isolatedDevice,
  iframeSrc,
  sandbox,
  connectProxy,
  proxyConnectingLabel,
} = useBrowserProxy({ standalone: props.standalone ?? false, current: () => current.value });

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
    <BrowserToolbar
      v-model:address="address"
      v-model:proxy="proxy"
      :can-back="index > 0"
      :can-forward="index < history.length - 1"
      :current="current"
      :is-busy="isBusy"
      :dev-url="devUrl"
      :standalone="standalone"
      :open-external-title="openExternalTitle"
      @step="step"
      @reload="reload"
      @go="go"
      @open-external="browserCommands.run(openExternalCommand)"
    />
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

      <BrowserOverlay
        :stage-overlay="stageOverlay"
        :current="current"
        :proxy-connecting-label="proxyConnectingLabel"
        :page-loading-label="pageLoadingLabel"
        :proxy-error="proxyError"
        :page-error="pageError"
        :slow-loading="slowLoading"
        :via-proxy="viaProxy"
        :remote="remote"
        :standalone="standalone"
        :dev-url="devUrl"
        @reload="reload"
        @connect-proxy="connectProxy(true)"
        @open-direct="openDirect"
        @open-external="browserCommands.run(openExternalCommand)"
        @go-dev="go(devUrl)"
      />
    </div>
  </UiPanel>
</template>

<style scoped>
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
</style>
