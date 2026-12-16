<script setup lang="ts">
import type { UsageSource } from "@ai-projector/core/modules/usage-analytics/index.ts";
import UiCard from "../../../common/ui/UiCard.vue";
import UiInline from "../../../common/ui/UiInline.vue";

interface SourceRow extends UsageSource {
  statusLabel: string;
  note: string;
}
defineProps<{ sourceRows: SourceRow[] }>();
</script>

<template>
  <div class="section-content">
    <UiCard v-if="sourceRows.length" appearance="frame" as="section">
      <header class="card-head">
        <h4>Источники журналов</h4>
        <span>нативные логи агентов</span>
      </header>
      <div class="sources">
        <div
          v-for="source in sourceRows"
          :key="source.agent"
          class="source"
          :class="`source-${source.status}`"
        >
          <UiInline :gap="2" justify="between" wrap>
            <strong>{{ source.label }}</strong>
            <span class="source-status">{{ source.statusLabel }}</span>
          </UiInline>
          <span class="source-note">{{ source.note }}</span>
        </div>
      </div>
      <p class="task-note">
        Codex, OpenCode, Kimi и Cursor читаются из своих журналов, поэтому в расход попадают и
        запуски в терминале. Ошибка чтения показана отдельно и не превращается в ноль токенов.
      </p>
    </UiCard>
  </div>
</template>

<style scoped>
.section-content {
  display: grid;
  gap: var(--sp-3);
}
.card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-3);
}
.card-head h4 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.card-head span {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.wide {
  grid-column: 1 / -1;
}
.task-note {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.sources {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--sp-2);
}
.source {
  display: grid;
  gap: 2px;
  padding: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
}
.source strong {
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.source-status,
.source-note {
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.35;
}
.source-error {
  border-color: var(--err);
}
.source-unavailable {
  opacity: 0.75;
}
</style>
