<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiDisclosureSummary from "../../../common/ui/UiDisclosureSummary.vue";
import { computed } from "vue";
import type { AgentNotice } from "../../agent-core/index.ts";

const props = defineProps<{ notice: AgentNotice }>();

const URL_PATTERN = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/;
// Agents send plain text; only its links are made clickable.
const pieces = computed(() =>
  (props.notice.description ?? "")
    .split(URL_PATTERN)
    .filter(Boolean)
    .map((text, index) => ({ key: index, text, link: URL_PATTERN.test(text) })),
);
const icon = computed(() => (props.notice.severity === "info" ? "info" : "circle-alert"));
</script>

<template>
  <details
    v-if="notice.description"
    class="notice"
    :class="notice.severity"
    :role="notice.severity === 'info' ? 'note' : 'alert'"
  >
    <UiDisclosureSummary variant="fit" class="notice-summary">
      <ProjectorIcon :name="icon" class="notice-icon" aria-hidden="true" />
      <span v-if="notice.source" class="notice-source">{{ notice.source }}</span>
      <span class="notice-title u-truncate" :title="notice.title">{{ notice.title }}</span>
      <ProjectorIcon name="chevron-right" class="notice-chevron" aria-hidden="true" />
    </UiDisclosureSummary>
    <p class="notice-description">
      <template v-for="piece in pieces" :key="piece.key">
        <a v-if="piece.link" :href="piece.text" target="_blank" rel="noopener noreferrer">{{
          piece.text
        }}</a>
        <template v-else>{{ piece.text }}</template>
      </template>
    </p>
  </details>
  <div
    v-else
    class="notice"
    :class="notice.severity"
    :role="notice.severity === 'info' ? 'note' : 'alert'"
  >
    <div class="notice-summary plain">
      <ProjectorIcon :name="icon" class="notice-icon" aria-hidden="true" />
      <span v-if="notice.source" class="notice-source">{{ notice.source }}</span>
      <span class="notice-title u-truncate" :title="notice.title">{{ notice.title }}</span>
    </div>
  </div>
</template>

<style scoped>
.notice {
  margin: 0 0 var(--sp-3);
  max-width: 100%;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.notice:last-child {
  margin-bottom: 0;
}
svg {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}
.notice-summary.plain {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 0;
  max-width: 100%;
}
.notice-icon {
  color: var(--faint);
}
.warning .notice-icon {
  color: var(--warn);
}
.error .notice-icon {
  color: var(--err);
}
.notice-source {
  flex-shrink: 0;
  color: var(--faint);
}
.notice-title {
  min-width: 0;
  color: var(--text-2);
}
.notice-chevron {
  width: 12px;
  transition: transform var(--t-fast);
}
.notice[open] > summary .notice-chevron {
  transform: rotate(90deg);
}
.notice-description {
  margin: var(--sp-1) 0 0;
  padding-left: var(--sp-3);
  border-left: 1px solid var(--line);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.notice-description a {
  color: inherit;
  text-decoration: underline;
  text-decoration-color: var(--line);
}
.notice-description a:hover {
  color: var(--text);
}
@media (prefers-reduced-motion: reduce) {
  .notice-chevron {
    transition: none;
  }
}
</style>
