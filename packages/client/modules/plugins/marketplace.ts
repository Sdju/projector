import { ref, shallowRef } from "vue";
import { searchPlugins, type PluginSearchResult } from "./client.ts";

export function usePluginMarketplace() {
  const query = ref("");
  const results = shallowRef<PluginSearchResult[]>([]);
  const busy = ref(false);
  const error = ref("");
  let disposed = false;

  async function search(value: string) {
    if (busy.value) throw new Error("Дождитесь завершения поиска");
    busy.value = true;
    error.value = "";
    try {
      const found = await searchPlugins(value.trim());
      if (!disposed) results.value = found;
      return found;
    } catch (reason) {
      if (!disposed) error.value = reason instanceof Error ? reason.message : "Ошибка поиска npm";
      throw reason;
    } finally {
      if (!disposed) busy.value = false;
    }
  }

  return {
    query,
    results,
    busy,
    error,
    search,
    dispose: () => {
      disposed = true;
    },
  };
}
