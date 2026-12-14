<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiSpinner from "../../../common/ui/UiSpinner.vue";
import { zenMode } from "../../../common/utilities/zen-mode.ts";

/** Read-only task frame: kind icon, title, elapsed meta, host tools and owner actions; the body stays with the owner. */
withDefaults(
  defineProps<{
    title: string;
    hint?: string;
    /** Agent, model and knobs; kept out of the truncated status line. */
    run?: string;
    meta: string;
    running?: boolean;
    kind?: string;
    label: string;
  }>(),
  { hint: "", run: "" },
);
</script>

<template>
  <section class="task-frame" :aria-label="label">
    <header v-show="!zenMode" class="head">
      <slot name="leading" />
      <ProjectorIcon
        :name="kind === 'shell' ? 'terminal' : 'bot'"
        class="kind"
        aria-hidden="true"
      />
      <div class="titles">
        <div class="title u-truncate" :title="hint || title">{{ title }}</div>
        <div class="meta">
          <UiSpinner v-if="running" />
          <span v-if="run" class="run" :title="run">{{ run }}</span>
          <span v-if="run && meta" class="sep" aria-hidden="true">·</span>
          <span class="status">{{ meta }}</span>
        </div>
      </div>
      <slot name="tools" />
      <slot name="actions" />
    </header>
    <slot />
  </section>
</template>

<style scoped>
.task-frame {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.head {
  display: flex;
  gap: var(--sp-2);
  align-items: center;
  padding: var(--sp-2) var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.head svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.kind {
  color: var(--faint);
}
.titles {
  display: grid;
  min-width: 0;
  flex: 1;
}
.title {
  color: var(--text);
  font-size: var(--fs-sm);
}
.meta {
  display: flex;
  gap: var(--sp-1);
  align-items: center;
  min-width: 0;
  color: var(--faint);
}
.run {
  min-width: 0;
  overflow: hidden;
  color: var(--muted);
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 0 1 auto;
}
.sep,
.status {
  flex-shrink: 0;
  white-space: nowrap;
}
</style>
