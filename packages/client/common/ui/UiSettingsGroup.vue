<script setup lang="ts">
import { useId } from "vue";
import ProjectorIcon from "../icons/ProjectorIcon.vue";

/** A titled card of one settings topic; the page shell lays several of them out in a column. */
defineProps<{
  title: string;
  hint?: string;
  icon?: string;
  tone?: "neutral" | "warning";
}>();
const headingId = useId();
</script>

<template>
  <section class="ui-settings-group" :class="tone ?? 'neutral'" :aria-labelledby="headingId">
    <header class="group-heading">
      <span v-if="icon" class="group-icon"><ProjectorIcon :name="icon" aria-hidden="true" /></span>
      <div class="group-title">
        <h2 :id="headingId">{{ title }}</h2>
        <p v-if="hint">{{ hint }}</p>
      </div>
      <div v-if="$slots.actions" class="group-actions"><slot name="actions" /></div>
    </header>
    <div v-if="$slots.default" class="group-body"><slot /></div>
  </section>
</template>

<style scoped>
.ui-settings-group {
  container-type: inline-size;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
}
.warning {
  border-color: color-mix(in srgb, var(--warn) 40%, var(--line));
  background: color-mix(in srgb, var(--warn) 8%, var(--bg-2));
}
.group-heading {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding: var(--sp-4) var(--sp-5) 0;
}
.group-heading:last-child {
  padding-bottom: var(--sp-4);
}
.group-title {
  flex: 1;
  min-width: 0;
}
.group-heading h2 {
  margin: 0;
  font-size: var(--fs-md);
  font-weight: 600;
  line-height: 32px;
}
.group-heading p {
  margin: calc(var(--sp-1) * -1) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: var(--lh);
}
.group-icon {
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
.group-icon svg {
  width: 16px;
  height: 16px;
}
.group-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--sp-2);
  min-height: 32px;
}
.group-body {
  min-width: 0;
  padding: var(--sp-4) var(--sp-5) var(--sp-5);
}
@container (max-width: 460px) {
  .group-heading {
    flex-wrap: wrap;
    padding: var(--sp-3) var(--sp-3) 0;
  }
  .group-actions {
    justify-content: flex-start;
    width: 100%;
  }
  .group-body {
    padding: var(--sp-3);
  }
}
</style>
