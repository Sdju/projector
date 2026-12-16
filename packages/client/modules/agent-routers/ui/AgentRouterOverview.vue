<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import type { AgentRouter } from "@ai-projector/core/modules/agent-router/index.ts";
import { STRATEGY_LABEL } from "../model/router-draft.ts";

defineProps<{
  routers: AgentRouter[];
  agents: ReadonlyArray<{ backend: string; title: string }>;
  busy: boolean;
}>();
const emit = defineEmits<{ create: []; open: [id: string] }>();
</script>

<template>
  <div class="overview-head">
    <div>
      <h3>Каскады моделей</h3>
      <p class="summary">
        Соберите каскад моделей и назначьте его роли. При запуске Projector проверит доступность и
        расход квот.
      </p>
    </div>
    <UiButton appearance="solid" size="sm" :disabled="busy" @click="emit('create')">
      <ProjectorIcon name="plus" class="ico" aria-hidden="true" />
      Новый роутер
    </UiButton>
  </div>

  <div class="router-grid">
    <button
      v-for="item in routers"
      :key="item.id"
      type="button"
      class="router-tile"
      @click="emit('open', item.id)"
    >
      <span class="tile-icon">
        <ProjectorIcon name="git-branch" class="ico-lg" aria-hidden="true" />
      </span>
      <span class="tile-copy">
        <span class="tile-head">
          <span class="tile-title">{{ item.name }}</span>
        </span>
        <span class="tile-sub">
          {{ STRATEGY_LABEL[item.strategy] }} ·
          {{
            item.candidates
              .map((c) => agents.find((a) => a.backend === c.backend)?.title ?? c.backend)
              .join(" → ")
          }}
        </span>
        <span v-if="item.description" class="tile-desc">{{ item.description }}</span>
      </span>
      <ProjectorIcon name="chevron-right" class="tile-chev" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.overview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
h3 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 600;
}
.summary {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-xs);
  line-height: 1.5;
}
.router-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--sp-2);
}
.router-tile {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.router-tile:hover {
  border-color: var(--line-strong);
  background: var(--bg-3);
}
.tile-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-3);
  color: var(--muted);
  flex-shrink: 0;
}
.tile-copy {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.tile-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
.tile-title,
.tile-sub,
.tile-desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tile-title {
  font-size: var(--fs-xs);
  font-weight: 600;
}
.tile-sub {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
.tile-desc {
  font-size: var(--fs-2xs);
  color: var(--faint);
}
.tile-chev {
  width: 14px;
  height: 14px;
  color: var(--faint);
  flex-shrink: 0;
}
.ico {
  width: 13px;
  height: 13px;
}
.ico-lg {
  width: 16px;
  height: 16px;
}
</style>
