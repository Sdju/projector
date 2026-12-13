<script setup lang="ts">
import ProjectorIcon from "../icons/ProjectorIcon.vue";
import UiPopupSurface from "./UiPopupSurface.vue";
import {
  dismissNotice,
  dismissToast,
  holdToast,
  notices,
  releaseToast,
  toasts,
  type Notice,
} from "../utilities/notice.ts";

/** Слой информационных тултипов и карточек ошибок (см. utilities/notice.ts). */
const GAP = 8;
const EDGE = 16;
function place(notice: Notice) {
  // Над якорем; у верхнего края окна — под ним. Не выходит за боковые края.
  const below = notice.y < 56;
  return {
    left: `${Math.min(Math.max(notice.x, EDGE + 40), window.innerWidth - EDGE - 40)}px`,
    top: `${below ? notice.y + notice.height + GAP : notice.y - GAP}px`,
    translate: below ? "-50% 0" : "-50% -100%",
  };
}

function leaveToastFocus(id: number, event: FocusEvent) {
  const card = event.currentTarget as HTMLElement;
  if (!(event.relatedTarget instanceof Node) || !card.contains(event.relatedTarget)) {
    releaseToast(id, "focus");
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="notice-layer" aria-live="polite">
      <UiPopupSurface
        border="strong"
        radius="md"
        surface="tertiary"
        v-for="notice in notices"
        :key="notice.id"
        class="notice"
        :class="[notice.kind, { below: notice.y < 56 }]"
        :role="notice.kind === 'error' ? 'alert' : 'status'"
        :style="place(notice)"
        @click="dismissNotice(notice.id)"
      >
        <ProjectorIcon name="check" v-if="notice.kind === 'success'" aria-hidden="true" />
        <ProjectorIcon name="circle-alert" v-else aria-hidden="true" />
        <span>{{ notice.text }}</span>
      </UiPopupSurface>
    </div>
    <div v-if="toasts.length" class="toast-layer" role="region" aria-label="Ошибки">
      <article
        v-for="toast in toasts"
        :key="toast.id"
        class="toast"
        role="alert"
        @mouseenter="holdToast(toast.id, 'pointer')"
        @mouseleave="releaseToast(toast.id, 'pointer')"
        @focusin="holdToast(toast.id, 'focus')"
        @focusout="leaveToastFocus(toast.id, $event)"
      >
        <header class="toast-head">
          <ProjectorIcon name="circle-alert" class="toast-icon" aria-hidden="true" />
          <span class="toast-title">{{ toast.title }}</span>
          <button
            type="button"
            class="toast-close"
            aria-label="Закрыть"
            title="Закрыть"
            @click="dismissToast(toast.id)"
          >
            <ProjectorIcon name="x" aria-hidden="true" />
          </button>
        </header>
        <p v-if="toast.hint" class="toast-hint">{{ toast.hint }}</p>
        <p class="toast-text">{{ toast.text }}</p>
        <footer v-if="toast.action" class="toast-footer">
          <button
            type="button"
            class="toast-action"
            @click="
              toast.action.run();
              dismissToast(toast.id);
            "
          >
            {{ toast.action.label }}
          </button>
        </footer>
      </article>
    </div>
  </Teleport>
</template>

<style scoped>
.notice-layer {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-popover) + 10);
  pointer-events: none;
}
.notice {
  position: absolute;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  max-width: min(360px, calc(100vw - 2 * var(--sp-4)));
  padding: var(--sp-1) var(--sp-3);
  color: var(--text);
  font-size: var(--fs-xs);
  line-height: var(--lh);
  animation: notice-in var(--t-base);
}
.notice svg {
  flex: none;
  width: 14px;
  height: 14px;
}
.notice.success svg {
  color: var(--run);
}
.notice.error {
  pointer-events: auto;
  cursor: pointer;
  align-items: flex-start;
  padding: var(--sp-2) var(--sp-3);
  border-color: var(--err);
  background: color-mix(in srgb, var(--err) 10%, var(--popup-surface-tint, var(--bg-2)));
  color: var(--err);
}
.notice.error svg {
  margin-top: 2px;
}
.notice::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: -5px;
  width: 8px;
  height: 8px;
  translate: -50%;
  rotate: 45deg;
  border: solid var(--line-strong);
  border-width: 0 1px 1px 0;
  background: inherit;
}
.notice.below::after {
  bottom: auto;
  top: -5px;
  rotate: 225deg;
}
.notice.error::after {
  border-color: var(--err);
}
.toast-layer {
  position: fixed;
  right: var(--sp-4);
  bottom: 40px;
  z-index: calc(var(--z-popover) + 10);
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  width: min(400px, calc(100vw - 2 * var(--sp-4)));
  max-height: calc(100dvh - 40px - var(--sp-4));
  overflow: auto;
}
.toast {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--sp-2) var(--sp-2) var(--sp-2) var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--err) 55%, var(--line-strong));
  border-left: 3px solid var(--err);
  border-radius: var(--r-md);
  background: var(--popup-surface-tint, var(--bg-2));
  backdrop-filter: var(--popup-surface-filter, none);
  box-shadow: var(--shadow-popover);
  color: var(--text);
  font-size: var(--fs-xs);
  line-height: var(--lh);
  pointer-events: auto;
  animation: notice-in var(--t-base);
}
.toast-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
.toast-icon {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--err);
}
.toast-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  color: var(--text);
}
.toast-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin: -2px -2px 0 0;
  border-radius: var(--r-sm);
  color: var(--muted);
}
.toast-close svg {
  width: 12px;
  height: 12px;
}
.toast-close:hover {
  background: var(--hover);
  color: var(--text);
}
.toast-hint {
  margin: 0;
  padding-left: calc(14px + var(--sp-2));
  overflow-wrap: anywhere;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.toast-text {
  margin: 0;
  padding-left: calc(14px + var(--sp-2));
  max-height: 40vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--text-2);
  line-height: 1.45;
}
.toast-footer {
  display: flex;
  justify-content: flex-end;
  padding-top: 2px;
}
.toast-action {
  padding: 0 var(--sp-2);
  border-radius: var(--r-sm);
  color: var(--text);
  text-decoration: underline;
}
.toast-action:hover {
  background: var(--hover);
}
@keyframes notice-in {
  from {
    opacity: 0;
    margin-top: 4px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .notice,
  .toast {
    animation: none;
  }
}
</style>
