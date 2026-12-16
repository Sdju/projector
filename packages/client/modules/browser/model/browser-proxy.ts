import { computed, onMounted, ref } from "vue";
import {
  isLocalBrowserTarget,
  proxyAvailableFor,
  proxySuffix,
  proxyUrl,
} from "@ai-projector/core/modules/browser/index.ts";
import { deviceApiPrefix, deviceBase } from "../../../common/utilities/device-url.ts";
import { browserProxySession, type BrowserProxySession } from "../proxy-key.ts";

export type ProxyMode = "auto" | "on" | "off";
export type ProxyState = "idle" | "connecting" | "ready" | "error";

export function useBrowserProxy(options: { standalone: boolean; current: () => string }) {
  const proxy = ref<ProxyMode>(options.standalone ? "on" : "auto");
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
    proxy.value === "auto"
      ? remote || !isLocalBrowserTarget(options.current())
      : proxy.value === "on",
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
    const address = options.current();
    if (!address) return "";
    if (!viaProxy.value) return address;
    if (!proxySession.value) return "";
    return (
      proxyUrl(
        address,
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
      return new URL(options.current()).origin === location.origin
        ? base
        : `${base} allow-same-origin`;
    } catch {
      return base;
    }
  });

  const proxyConnectingLabel = computed(() =>
    remote ? "Настройка прокси устройства…" : "Настройка прокси…",
  );

  return {
    proxy,
    device,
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
  };
}
