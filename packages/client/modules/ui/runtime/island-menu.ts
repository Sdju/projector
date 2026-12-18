import { computed, nextTick, onBeforeUnmount, ref, useId, type CSSProperties } from "vue";
import { onClickOutside, useEventListener } from "@vueuse/core";
import { useCompactViewport } from "./compact-viewport.ts";

/** Общий lifecycle острова; содержимое и политика обхода остаются у владельца. */
export function useIslandMenu(options: {
  anchor: "left" | "right" | (() => "left" | "right");
  /** `above` растёт вверх от нижнего края триггера, для триггеров у нижней кромки окна. */
  placement?: "below" | "above" | (() => "below" | "above");
  initialFocus: string | readonly string[];
  returnFocus?: string;
  items?: string;
  horizontalArrows?: boolean;
  closeOnTab?: boolean;
  /** Additional teleported surfaces that belong to this menu. */
  ignore?: string[];
}) {
  const open = ref(false);
  const trigger = ref<HTMLElement>();
  const island = ref<HTMLElement>();
  const active = ref(0);
  const compact = useCompactViewport();
  const id = useId();
  const origin = ref<CSSProperties>({});
  const style = computed(() => (compact.value ? undefined : origin.value));
  let generation = 0;
  let openWidth = 0;
  let disposed = false;
  const items = () => [
    ...(island.value?.querySelectorAll<HTMLElement>(options.items ?? "button") ?? []),
  ];
  const available = () => items().filter((item) => !item.matches(":disabled"));

  function trackFocus() {
    const index = items().indexOf(document.activeElement as HTMLElement);
    if (index >= 0) active.value = index;
  }
  function close(restoreFocus = true) {
    if (!open.value) return;
    ++generation;
    open.value = false;
    if (restoreFocus && !disposed) {
      const root = trigger.value;
      const nested = root?.querySelector<HTMLElement>(options.returnFocus ?? "button");
      // Context menus open from the row itself; there is no nested button to restore to.
      (nested ?? root)?.focus?.();
    }
  }
  async function toggle(force = !open.value) {
    if (disposed || force === open.value) return;
    if (!force) return close();
    const bounds = trigger.value?.getBoundingClientRect();
    if (!bounds) return;
    const current = ++generation;
    const anchor = typeof options.anchor === "function" ? options.anchor() : options.anchor;
    const placement =
      typeof options.placement === "function" ? options.placement() : options.placement;
    const top = Math.max(8, bounds.top - 4);
    const bottom = Math.max(8, window.innerHeight - bounds.bottom - 4);
    origin.value = {
      [anchor]: `${anchor === "left" ? bounds.left - 4 : window.innerWidth - bounds.right - 4}px`,
      ...(placement === "above"
        ? { bottom: `${bottom}px`, maxHeight: `calc(100dvh - ${bottom}px - 8px)` }
        : { top: `${top}px`, "--island-top": `${top}px` }),
    };
    active.value = 0;
    openWidth = window.innerWidth;
    open.value = true;
    await nextTick();
    if (disposed || !open.value || current !== generation) return;
    if (!compact.value && island.value) {
      const width = island.value.getBoundingClientRect().width;
      const offset = anchor === "left" ? bounds.left - 4 : window.innerWidth - bounds.right - 4;
      origin.value = {
        ...origin.value,
        [anchor]: `${Math.max(8, Math.min(offset, window.innerWidth - width - 8))}px`,
      };
    }
    const selectors =
      typeof options.initialFocus === "string" ? [options.initialFocus] : options.initialFocus;
    const first = selectors
      .map((selector) => island.value?.querySelector<HTMLElement>(selector))
      .find(
        (item) =>
          item &&
          !item.matches(":disabled") &&
          (!compact.value || !item.matches("input, textarea, select, [contenteditable]")),
      );
    (
      first ??
      available()[0] ??
      island.value?.querySelector<HTMLElement>("button:not(:disabled)")
    )?.focus();
    trackFocus();
  }
  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab" && options.closeOnTab) {
      // Return to the trigger before native Tab moves to the next/previous control.
      close();
    } else {
      const next =
        event.key === "ArrowDown" || (options.horizontalArrows && event.key === "ArrowRight");
      const previous =
        event.key === "ArrowUp" || (options.horizontalArrows && event.key === "ArrowLeft");
      if (!next && !previous) return;
      const list = available();
      if (!list.length) return;
      event.preventDefault();
      const index = list.indexOf(document.activeElement as HTMLElement);
      const target =
        index < 0
          ? next
            ? 0
            : list.length - 1
          : (index + (next ? 1 : -1) + list.length) % list.length;
      list[target]?.focus();
      trackFocus();
    }
  }
  onClickOutside(island, () => close(false), { ignore: [trigger, ...(options.ignore ?? [])] });
  useEventListener(window, "resize", () => {
    // Mobile keyboards resize the viewport vertically without changing the menu's layout.
    if (window.innerWidth !== openWidth) close();
  });
  useEventListener(window, "blur", () => close(false));
  onBeforeUnmount(() => {
    disposed = true;
    ++generation;
    open.value = false;
  });
  return { open, trigger, island, active, compact, id, style, toggle, close, keydown, trackFocus };
}
