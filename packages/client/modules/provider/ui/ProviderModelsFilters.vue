<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import { providerModelCapabilityTitle } from "@ai-projector/core/modules/providers/catalog/index.ts";
import type { ProviderModelCapability } from "../model/types.ts";
import { type ModelSortKey, capabilityIcon } from "../model/model-facts.ts";

defineProps<{
  showToolbar: boolean;
  hasNonChat: boolean;
  availableCapabilities: ProviderModelCapability[];
  hasFree: boolean;
  hasActiveFilters: boolean;
}>();
const emit = defineEmits<{ toggleCapability: [cap: ProviderModelCapability]; resetFilters: [] }>();
const query = defineModel<string>("query", { required: true });
const sort = defineModel<ModelSortKey>("sort", { required: true });
const chatOnly = defineModel<boolean>("chatOnly", { required: true });
const freeOnly = defineModel<boolean>("freeOnly", { required: true });
const selectedCaps = defineModel<ProviderModelCapability[]>("selectedCaps", { required: true });
</script>

<template>
  <UiStack v-if="showToolbar" :gap="2" class="toolbar">
    <div class="search-sort-row">
      <div class="search-wrap">
        <ProjectorIcon name="search" class="search-icon" aria-hidden="true" />
        <UiControl
          v-model="query"
          class="search-input"
          aria-label="Поиск моделей"
          placeholder="Поиск по ID, имени или описанию…"
          spellcheck="false"
        />
        <button
          v-if="query"
          type="button"
          class="search-clear"
          aria-label="Очистить поиск"
          @click="query = ''"
        >
          <ProjectorIcon name="x" />
        </button>
      </div>

      <UiControl
        as="select"
        class="sort-select"
        aria-label="Сортировка моделей"
        :value="sort"
        @change="sort = ($event.target as HTMLSelectElement).value as ModelSortKey"
      >
        <option value="default">По умолчанию</option>
        <option value="name">По имени (A–Z)</option>
        <option value="price-asc">Сначала дешевле</option>
        <option value="context-desc">Больше контекста</option>
      </UiControl>
    </div>

    <UiInline
      v-if="hasNonChat || availableCapabilities.length || hasFree || hasActiveFilters"
      wrap
      :gap="1"
      class="filter-pills"
    >
      <button
        v-if="hasNonChat"
        type="button"
        class="filter-pill"
        :class="{ active: chatOnly }"
        :aria-pressed="chatOnly"
        @click="chatOnly = !chatOnly"
      >
        <ProjectorIcon name="message-square" class="pill-icon" aria-hidden="true" />
        Только чат
      </button>

      <button
        v-for="cap in availableCapabilities"
        :key="cap"
        type="button"
        class="filter-pill"
        :class="{ active: selectedCaps.includes(cap) }"
        :aria-pressed="selectedCaps.includes(cap)"
        @click="emit('toggleCapability', cap)"
      >
        <ProjectorIcon :name="capabilityIcon(cap)" class="pill-icon" aria-hidden="true" />
        {{ providerModelCapabilityTitle(cap) }}
      </button>

      <button
        v-if="hasFree"
        type="button"
        class="filter-pill"
        :class="{ active: freeOnly }"
        :aria-pressed="freeOnly"
        @click="freeOnly = !freeOnly"
      >
        <ProjectorIcon name="sparkles" class="pill-icon" aria-hidden="true" />
        Бесплатные
      </button>

      <button
        v-if="hasActiveFilters"
        type="button"
        class="reset-link"
        @click="emit('resetFilters')"
      >
        сбросить
      </button>
    </UiInline>
  </UiStack>
</template>

<style scoped>
.search-sort-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--sp-2);
  align-items: center;
}

.search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}

.search-icon {
  position: absolute;
  left: 9px;
  width: 14px;
  height: 14px;
  color: var(--muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  padding-left: 28px;
  padding-right: 26px;
}

.search-clear {
  position: absolute;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.search-clear:hover {
  color: var(--text);
  background: var(--hover);
}

.search-clear :deep(.projector-icon) {
  width: 13px;
  height: 13px;
}

.sort-select {
  width: auto;
  min-width: 10.5rem;
}

@container (max-width: 28rem) {
  .search-sort-row {
    grid-template-columns: 1fr;
  }
  .sort-select {
    width: 100%;
  }
}

.filter-pills {
  align-items: center;
}

.filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-2xs);
  cursor: pointer;
  transition:
    border-color var(--t-fast),
    background var(--t-fast),
    color var(--t-fast);
}

.filter-pill:hover {
  border-color: var(--line-strong);
  color: var(--text);
}

.filter-pill.active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--text);
}

.pill-icon {
  width: 12px;
  height: 12px;
}

.reset-link {
  padding: 2px 6px;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: var(--fs-2xs);
  cursor: pointer;
}

.reset-link:hover {
  text-decoration: underline;
}
</style>
