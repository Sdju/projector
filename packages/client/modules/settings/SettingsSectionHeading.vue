<script setup lang="ts">
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";

interface SectionHeading {
  title: string;
  description?: string;
  trail: string[];
  icon?: string;
  badge?: { component: unknown; props?: Record<string, unknown> };
}

defineProps<{ heading: SectionHeading }>();
</script>

<template>
  <header class="section-heading">
    <span v-if="heading.badge || heading.icon" class="heading-icon">
      <component :is="heading.badge.component" v-if="heading.badge" v-bind="heading.badge.props" />
      <ProjectorIcon v-else-if="heading.icon" :name="heading.icon" aria-hidden="true" />
    </span>
    <div class="heading-text">
      <p class="heading-trail">
        <template v-for="(part, index) in heading.trail" :key="index">
          <ProjectorIcon v-if="index" name="chevron-right" aria-hidden="true" />{{ part }}
        </template>
      </p>
      <h2>{{ heading.title }}</h2>
      <p v-if="heading.description" class="heading-description">
        {{ heading.description }}
      </p>
    </div>
  </header>
</template>

<style scoped>
.section-heading {
  display: flex;
  align-items: flex-start;
  gap: var(--sp-3);
  padding-bottom: var(--sp-2);
}
.heading-icon {
  display: grid;
  place-items: center;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
  color: var(--text-2);
}
.heading-icon svg {
  width: 20px;
  height: 20px;
  color: inherit;
}
.heading-text {
  min-width: 0;
}
.heading-trail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  margin: 0 0 2px;
  color: var(--faint);
  font-size: var(--fs-2xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.heading-trail svg {
  width: 11px;
  height: 11px;
  color: inherit;
}
.section-heading h2 {
  margin: 0 0 var(--sp-1);
  font-size: var(--fs-lg);
  font-weight: 600;
  line-height: 1.25;
}
.heading-description {
  margin: 0;
  max-width: 72ch;
  font-size: var(--fs-sm);
  color: var(--muted);
  line-height: var(--lh);
}
</style>
