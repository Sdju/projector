import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";

/** Shared loading, live-refresh and busy/error state for bot items and waits cards. */
export function useBotWorkList<T>(
  botId: () => string,
  load: (id: string) => Promise<T[]>,
  loadError: string,
) {
  const rows = ref<T[]>([]) as Ref<T[]>;
  const busy = ref("");
  const loading = ref(false);
  const error = ref("");
  const openForm = ref(false);
  let poll: ReturnType<typeof setTimeout> | undefined;

  async function reload(): Promise<void> {
    loading.value = true;
    try {
      rows.value = await load(botId());
      error.value = "";
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : loadError;
      throw cause;
    } finally {
      loading.value = false;
    }
  }

  async function perform<R>(key: string, action: () => Promise<R>): Promise<R> {
    busy.value = key;
    error.value = "";
    try {
      return await action();
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : "Не удалось выполнить действие";
      throw cause;
    } finally {
      busy.value = "";
    }
  }

  const schedulePoll = () => {
    clearTimeout(poll);
    poll = setTimeout(() => void reload().catch(() => {}), 250);
  };

  watch(
    botId,
    () => {
      rows.value = [];
      error.value = "";
      openForm.value = false;
      void reload().catch(() => {});
    },
    { immediate: true },
  );
  onMounted(() => {
    window.addEventListener("projector:runs-changed", schedulePoll);
    window.addEventListener("projector:events-open", schedulePoll);
  });
  onBeforeUnmount(() => {
    clearTimeout(poll);
    window.removeEventListener("projector:runs-changed", schedulePoll);
    window.removeEventListener("projector:events-open", schedulePoll);
  });

  return { rows, busy, loading, error, openForm, reload, perform };
}
