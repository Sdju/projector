import { onBeforeUnmount, onMounted, type Ref } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate } from "vue-router";
import { confirmDialog } from "../../../common/utilities/dialog.ts";
import type { OpenFile } from "../open-file.ts";

/** Asks before closing a tab whose edits could not be saved to disk. */
export function confirmUnsavedClose(path: string): Promise<boolean> {
  return confirmDialog({
    title: "Закрыть без сохранения?",
    message: `Не удалось сохранить ${path}. Несохранённые изменения будут потеряны.`,
    confirmLabel: "Закрыть",
    tone: "danger",
  });
}

/** Guards navigation and window close while any tab holds unsaved edits. */
export function useDirtyGuard(ctx: {
  tabs: Ref<OpenFile[]>;
  saveFile: (file?: OpenFile) => Promise<boolean>;
  isDirty: (file: OpenFile) => boolean;
}) {
  async function canLeave() {
    const results = await Promise.all(ctx.tabs.value.map((file) => ctx.saveFile(file)));
    if (results.every(Boolean)) return true;
    return confirmDialog({
      title: "Уйти без сохранения?",
      message: "Не удалось сохранить изменения файлов. Несохранённые правки будут потеряны.",
      confirmLabel: "Уйти",
      tone: "danger",
    });
  }
  function windowBlur() {
    for (const file of ctx.tabs.value) void ctx.saveFile(file);
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    if (!ctx.tabs.value.some((file) => ctx.isDirty(file) || file.saving)) return;
    event.preventDefault();
    event.returnValue = "";
  }
  onBeforeRouteLeave(canLeave);
  onBeforeRouteUpdate((to, from) => to.path === from.path || canLeave());
  onMounted(() => {
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("blur", windowBlur);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", beforeUnload);
    window.removeEventListener("blur", windowBlur);
  });
}
