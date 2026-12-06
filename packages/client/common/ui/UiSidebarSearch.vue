<script setup lang="ts">
import UiControl from "./UiControl.vue";

/** Compact full-width search bar sitting directly below a sidebar panel header. */
withDefaults(
  defineProps<{
    placeholder?: string;
    ariaLabel?: string;
    bordered?: boolean;
  }>(),
  { placeholder: "Поиск…", bordered: true },
);
const model = defineModel<string>({ default: "" });
</script>

<template>
  <div class="ui-sidebar-search" :class="{ bordered }">
    <UiControl
      v-model="model"
      type="search"
      appearance="inset"
      class="search-input"
      :placeholder="placeholder"
      :aria-label="ariaLabel ?? placeholder"
    />
  </div>
</template>

<style scoped>
.ui-sidebar-search {
  flex-shrink: 0;
  padding: var(--sp-2) var(--sp-3);
}
.ui-sidebar-search.bordered {
  border-bottom: 1px solid var(--line);
}
.search-input {
  width: 100%;
  height: 28px;
  font-size: var(--fs-xs);
}
</style>
