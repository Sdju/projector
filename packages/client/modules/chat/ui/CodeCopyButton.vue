<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { copyWithNotice } from "../../../common/utilities/notice.ts";

const props = defineProps<{ source: () => string }>();
const button = ref<HTMLButtonElement>();
const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

async function copy() {
  const text = props.source();
  if (!text) return;
  if (!(await copyWithNotice(button.value, text, "Код скопирован", "Не удалось скопировать код")))
    return;
  copied.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    copied.value = false;
    timer = undefined;
  }, 2000);
}

onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <button
    ref="button"
    type="button"
    class="md-code-copy"
    :class="{ copied }"
    :aria-label="copied ? 'Код скопирован' : 'Копировать код'"
    :title="copied ? 'Скопировано' : 'Копировать код'"
    @click="copy"
  >
    <ProjectorIcon :name="copied ? 'check' : 'copy'" class="icon" aria-hidden="true" />
  </button>
</template>

<style scoped>
.md-code-copy {
  position: absolute;
  top: var(--sp-1);
  right: var(--sp-1);
  z-index: 1;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--theme-raised-background, var(--bg-3));
  color: var(--text-2);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 120ms ease,
    color 120ms ease;
}
:global(.md-code:hover .md-code-copy),
:global(.md-code:focus-within .md-code-copy),
.md-code-copy:focus-visible,
.md-code-copy.copied {
  opacity: 1;
}
.md-code-copy:hover,
.md-code-copy:focus-visible {
  color: var(--text);
}
.md-code-copy:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}
.md-code-copy.copied {
  color: var(--run);
}
@media (hover: none) {
  .md-code-copy {
    opacity: 0.72;
  }
  .md-code-copy:hover,
  .md-code-copy:focus-visible,
  .md-code-copy.copied {
    opacity: 1;
  }
}
.icon {
  width: 14px;
  height: 14px;
}
</style>
