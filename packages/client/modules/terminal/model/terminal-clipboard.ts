import { computed, ref } from "vue";
import { readTerminalClipboard, type TerminalClipboardFailure } from "../lib/clipboard.ts";

/** Вставка из буфера обмена и понятные сообщения о запрете/неподдержке браузера. */
export function useTerminalClipboard(options: {
  terminal: () => { paste(text: string): void; focus(): void } | undefined;
  running: () => boolean;
}) {
  const clipboardFailure = ref<TerminalClipboardFailure>();
  const clipboardBusy = ref(false);
  const clipboardErrorText = computed(() => {
    if (clipboardFailure.value === "denied")
      return "Доступ к буферу обмена запрещён. Разрешите «Буфер обмена» в настройках сайта, затем повторите вставку. Также работает Shift+Insert.";
    if (clipboardFailure.value === "unsupported")
      return "Браузер не поддерживает чтение буфера обмена. Вставьте текст через меню браузера или Shift+Insert.";
    return "Браузер не разрешил чтение буфера обмена. Нажмите «Разрешить вставку» и подтвердите доступ. Если диалог не появился, разрешите «Буфер обмена» в настройках сайта. Также работает Shift+Insert.";
  });

  async function pasteFromClipboard(): Promise<void> {
    if (clipboardBusy.value) return;
    clipboardBusy.value = true;
    try {
      const result = await readTerminalClipboard(navigator.clipboard, navigator.permissions);
      if (result.status === "success") {
        clipboardFailure.value = undefined;
        if (options.running()) {
          options.terminal()?.paste(result.text);
          options.terminal()?.focus();
        }
        return;
      }
      clipboardFailure.value = result.status;
    } finally {
      clipboardBusy.value = false;
    }
  }

  return { clipboardFailure, clipboardBusy, clipboardErrorText, pasteFromClipboard };
}
