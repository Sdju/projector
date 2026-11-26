<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import UiButton from "../../../common/ui/UiButton.vue";

const props = defineProps<{
  open: boolean;
  query: string;
  caseSensitive: boolean;
  total: number;
  activeIndex: number;
}>();

const emit = defineEmits<{
  "update:query": [value: string];
  "update:caseSensitive": [value: boolean];
  next: [];
  prev: [];
  close: [];
}>();

const input = ref<HTMLInputElement>();

watch(
  () => props.open,
  async (shown) => {
    if (!shown) return;
    await nextTick();
    input.value?.focus();
    input.value?.select();
  },
  { immediate: true },
);

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (event.shiftKey) emit("prev");
    else emit("next");
  }
}
</script>

<template>
  <div v-if="open" class="terminal-search" role="search" aria-label="Поиск в терминале">
    <input
      ref="input"
      type="search"
      class="search-input"
      :value="query"
      placeholder="Поиск в терминале…"
      aria-label="Поиск в терминале"
      @input="emit('update:query', ($event.target as HTMLInputElement).value)"
      @keydown="onKeydown"
    />
    <span class="search-count" aria-live="polite">
      {{ query ? `${total > 0 ? activeIndex + 1 : 0} / ${total}` : "" }}
    </span>
    <UiButton
      size="sm"
      :active="caseSensitive"
      :aria-pressed="caseSensitive"
      title="Учитывать регистр"
      aria-label="Учитывать регистр"
      @click="emit('update:caseSensitive', !caseSensitive)"
      >Aa</UiButton
    >
    <UiButton
      size="sm"
      :disabled="total === 0"
      title="Предыдущее совпадение (Shift+Enter)"
      aria-label="Предыдущее совпадение"
      @click="emit('prev')"
      >↑</UiButton
    >
    <UiButton
      size="sm"
      :disabled="total === 0"
      title="Следующее совпадение (Enter)"
      aria-label="Следующее совпадение"
      @click="emit('next')"
      >↓</UiButton
    >
    <UiButton
      size="sm"
      title="Закрыть поиск (Esc)"
      aria-label="Закрыть поиск"
      @click="emit('close')"
      >×</UiButton
    >
  </div>
</template>

<style scoped>
.terminal-search {
  position: absolute;
  top: 8px;
  right: 16px;
  z-index: 8;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border: 1px solid var(--line-strong);
  border-radius: var(--r-md);
  background: var(--bg-3);
  box-shadow: var(--shadow-popover);
}
.search-input {
  width: 180px;
  padding: 3px 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-2);
  color: var(--text);
  font: var(--fs-xs) var(--sans);
  outline: none;
}
.search-input:focus {
  border-color: var(--focus);
}
.search-count {
  min-width: 38px;
  color: var(--muted);
  font: var(--fs-2xs) var(--mono);
  text-align: center;
  font-variant-numeric: tabular-nums;
}
</style>
