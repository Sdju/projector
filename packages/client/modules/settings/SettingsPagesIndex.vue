<script setup lang="ts">
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import type { SettingsItem } from "./sections.ts";

defineProps<{ pages: SettingsItem[] }>();
const emit = defineEmits<{ open: [id: string] }>();
</script>

<template>
  <ul class="pages-index" aria-label="Страницы раздела">
    <li v-for="page in pages" :key="page.id">
      <button type="button" class="page-card" @click="emit('open', page.id)">
        <span class="page-icon">
          <component
            :is="page.badgeComponent"
            v-if="page.badgeComponent"
            v-bind="page.badgeProps"
          />
          <ProjectorIcon v-else :name="page.icon ?? 'file'" aria-hidden="true" />
        </span>
        <span class="page-text">
          <strong>{{ page.title }}</strong>
          <small v-if="page.description || page.hint">{{ page.description ?? page.hint }}</small>
        </span>
        <ProjectorIcon name="chevron-right" class="page-chevron" aria-hidden="true" />
      </button>
    </li>
  </ul>
</template>

<style scoped>
.pages-index {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--sp-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.page-card {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  height: 100%;
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
  color: var(--text);
  text-align: left;
}
.page-card:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.page-card:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 1px;
}
.page-icon {
  display: grid;
  place-items: center;
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--text-2);
}
.page-icon svg {
  width: 16px;
  height: 16px;
}
.page-text {
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;
}
.page-text strong {
  font-size: var(--fs-sm);
  font-weight: 500;
}
.page-text small {
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}
.page-chevron {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--faint);
}
</style>
