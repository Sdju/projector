import { onBeforeUnmount, ref, shallowRef } from "vue";
import {
  commandArgs,
  optionalStringArg,
  type useCommandScope,
} from "../../common/utilities/commands.ts";
import {
  fetchPluginPreview,
  type PluginInfo,
  type PluginSearchResult,
  type PluginSourcePreview,
} from "./client.ts";
import type { usePluginMarketplace } from "./marketplace.ts";

export interface SourcePreviewState {
  listing: PluginSearchResult;
  loading: boolean;
  error: string;
  preview?: PluginSourcePreview;
  info?: PluginInfo;
}

export function usePluginSourcePreview(
  scope: ReturnType<typeof useCommandScope>["scope"],
  marketplace: ReturnType<typeof usePluginMarketplace>,
) {
  const current = shallowRef<SourcePreviewState>();
  const loading = ref(false);
  let requestId = 0;
  let disposed = false;

  async function open(source: string) {
    const listing = marketplace.results.value.find((item) => item.source === source);
    if (!listing) throw new Error("Плагин не найден в текущем каталоге");
    const token = ++requestId;
    loading.value = true;
    marketplace.error.value = "";
    current.value = { listing, loading: true, error: "" };
    try {
      const preview = await fetchPluginPreview(source);
      if (disposed || token !== requestId) return;
      const { manifest } = preview;
      const contributions = manifest.projector.contributes;
      current.value = {
        listing,
        loading: false,
        error: "",
        preview,
        info: {
          id: manifest.name,
          version: manifest.version,
          description: manifest.description,
          status: "disabled",
          enabled: false,
          trusted: false,
          diagnostics: [],
          themes: preview.themes,
          agents: contributions.agents ?? [],
          balances: contributions.balances ?? [],
          http: contributions.http ?? [],
          languages: contributions.languages ?? [],
          panels: contributions.panels ?? [],
          tabs: contributions.tabs ?? [],
          settings: contributions.settings ?? [],
          dependencies: manifest.dependencies,
        },
      };
    } catch (reason) {
      if (!disposed && token === requestId) {
        const message =
          reason instanceof Error ? reason.message : "Не удалось загрузить описание плагина";
        current.value = { listing, loading: false, error: message };
      }
      throw reason;
    } finally {
      if (!disposed && token === requestId) loading.value = false;
    }
  }

  scope.registerCommand({
    id: "ide.plugins.preview",
    title: "Открыть описание плагина из каталога",
    description:
      "Показывает README и заявленные возможности пакета до установки, без запуска кода.",
    arguments: { source: "string: npm/Git specifier из результата поиска" },
    enabled: () => !loading.value,
    run: (value) => open(optionalStringArg(commandArgs(value), "source") ?? ""),
  });
  scope.registerCommand({
    id: "ide.plugins.preview.close",
    title: "Закрыть описание плагина из каталога",
    description: "Возвращает к результатам поиска.",
    run: () => {
      requestId += 1;
      loading.value = false;
      current.value = undefined;
    },
  });
  onBeforeUnmount(() => {
    disposed = true;
  });
  return { current, loading };
}
