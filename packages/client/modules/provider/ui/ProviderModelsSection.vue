<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiScrollArea from "../../../common/ui/UiScrollArea.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import {
  providerModelCapabilityTitle,
  providerModelKindOf,
} from "@ai-projector/core/modules/providers/catalog/index.ts";
import type { ModelPrice, OpenAIProviderPublic, ProviderModelCapability } from "../model/types.ts";
import ProviderModelRow from "./ProviderModelRow.vue";
import { useProviders } from "../model/store.ts";
import {
  type ModelRow,
  type ModelSortKey,
  capabilityIcon,
  compareModelRows,
  isFreeModel,
  matchesModelFilter,
  modelFacts,
} from "../model/model-facts.ts";

const PAGE_SIZE = 60;
const QUICK_CAPABILITIES: ProviderModelCapability[] = ["reasoning", "tools", "vision", "json"];

const props = defineProps<{ selected: OpenAIProviderPublic }>();
const emit = defineEmits<{ refresh: [] }>();

type ViewScope = "registered" | "catalog" | "all";
const scope = ref<ViewScope>("registered");
const query = ref("");
const chatOnly = ref(false);
const freeOnly = ref(false);
const selectedCaps = ref<ProviderModelCapability[]>([]);
const sort = ref<ModelSortKey>("default");
const expandedId = ref<string | null>(null);
const manualOpen = ref(false);
const manual = ref("");
const visibleLimit = ref(PAGE_SIZE);

const {
  registerModel,
  unregisterModel,
  renameModel,
  setModelContext,
  setModelPrice,
  setModelThinking,
  applyCatalogMetadata,
  modelInfo,
  remoteModels,
  fetchingModels,
  modelsError,
} = useProviders();

const hasRemote = computed(() => (remoteModels.value[props.selected.id]?.length ?? 0) > 0);
const fetching = computed(() => Boolean(fetchingModels.value[props.selected.id]));

watch(
  () => props.selected.id,
  () => {
    scope.value = hasRemote.value && props.selected.models.length === 0 ? "catalog" : "registered";
    query.value = "";
    chatOnly.value = false;
    freeOnly.value = false;
    selectedCaps.value = [];
    sort.value = "default";
    expandedId.value = null;
    manualOpen.value = false;
    manual.value = "";
    visibleLimit.value = PAGE_SIZE;
  },
);

watch([scope, query, chatOnly, freeOnly, selectedCaps, sort], () => {
  visibleLimit.value = PAGE_SIZE;
});

// When catalog finishes loading, show all models so freshly fetched items are immediately visible.
watch(fetching, (busy, wasBusy) => {
  if (wasBusy && !busy && hasRemote.value && scope.value === "registered") {
    scope.value = props.selected.models.length > 0 ? "all" : "catalog";
  }
});

const registeredRows = computed<ModelRow[]>(() => {
  const item = props.selected;
  return item.models.map((row) => {
    const info = modelInfo(item.id, row.id);
    return { ...row, on: true, info, facts: modelFacts(info) };
  });
});

const catalogOnlyRows = computed<ModelRow[]>(() => {
  const item = props.selected;
  const known = new Set(item.models.map((row) => row.id));
  return (remoteModels.value[item.id] ?? [])
    .filter((id) => !known.has(id))
    .map((id) => {
      const info = modelInfo(item.id, id);
      return { id, alias: id, on: false, info, facts: modelFacts(info) };
    });
});

const allRows = computed<ModelRow[]>(() => [...registeredRows.value, ...catalogOnlyRows.value]);

const scopedRows = computed<ModelRow[]>(() => {
  if (!hasRemote.value || scope.value === "registered") return registeredRows.value;
  if (scope.value === "catalog") return catalogOnlyRows.value;
  return allRows.value;
});

const availableCapabilities = computed<ProviderModelCapability[]>(() => {
  const present = new Set<ProviderModelCapability>();
  for (const row of allRows.value) {
    for (const cap of row.info?.capabilities ?? []) present.add(cap);
  }
  return QUICK_CAPABILITIES.filter((cap) => present.has(cap));
});

const hasNonChat = computed(() =>
  allRows.value.some((row) => row.info && providerModelKindOf(row.info) !== "chat"),
);

const hasFree = computed(() => allRows.value.some((row) => isFreeModel(row)));

const showToolbar = computed(
  () =>
    allRows.value.length > 4 ||
    hasRemote.value ||
    query.value.trim().length > 0 ||
    selectedCaps.value.length > 0 ||
    chatOnly.value ||
    freeOnly.value,
);

const hasActiveFilters = computed(
  () =>
    query.value.trim().length > 0 ||
    chatOnly.value ||
    freeOnly.value ||
    selectedCaps.value.length > 0,
);

const filteredRows = computed<ModelRow[]>(() => {
  const filter = {
    query: query.value,
    chatOnly: chatOnly.value,
    capabilities: selectedCaps.value,
    freeOnly: freeOnly.value,
  };
  return scopedRows.value
    .filter((row) => matchesModelFilter(row, filter))
    .sort((left, right) => compareModelRows(left, right, sort.value));
});

const visibleRows = computed(() => filteredRows.value.slice(0, visibleLimit.value));
const remainingCount = computed(() => Math.max(0, filteredRows.value.length - visibleLimit.value));

const duplicates = computed(() => {
  const seen = new Set<string>();
  return props.selected.models.some((row) => {
    const name = row.alias.trim() || row.id;
    return seen.size === seen.add(name).size;
  });
});

const nonChatRegistered = computed(() =>
  props.selected.models.filter((row) => {
    const info = modelInfo(props.selected.id, row.id);
    return info ? providerModelKindOf(info) !== "chat" : false;
  }),
);

function toggleCapability(cap: ProviderModelCapability): void {
  if (selectedCaps.value.includes(cap)) {
    selectedCaps.value = selectedCaps.value.filter((item) => item !== cap);
  } else {
    selectedCaps.value = [...selectedCaps.value, cap];
  }
}

function resetFilters(): void {
  query.value = "";
  chatOnly.value = false;
  freeOnly.value = false;
  selectedCaps.value = [];
}

function toggleExpand(id: string): void {
  expandedId.value = expandedId.value === id ? null : id;
}

function setPrice(id: string, field: keyof ModelPrice, value: string): void {
  const number = value.trim() === "" ? undefined : Number(value);
  setModelPrice(props.selected.id, id, field, Number.isFinite(number) ? number : undefined);
}

function setContext(id: string, value: string): void {
  setModelContext(props.selected.id, id, Number(value) || undefined);
}

function toggle(row: ModelRow, on: boolean): void {
  if (on) registerModel(props.selected.id, row.id);
  else unregisterModel(props.selected.id, row.id);
}

function addManual(): void {
  const id = manual.value.trim();
  if (!id) return;
  registerModel(props.selected.id, id);
  manual.value = "";
  manualOpen.value = false;
  expandedId.value = id;
  if (scope.value === "catalog") scope.value = "registered";
}
</script>

<template>
  <UiStack class="models-section" :gap="3">
    <!-- Верхняя панель: области просмотра и основные действия -->
    <UiInline wrap justify="between" :gap="2">
      <div v-if="hasRemote" class="scope-tabs" role="tablist" aria-label="Показать модели">
        <button
          type="button"
          role="tab"
          class="scope-tab"
          :class="{ active: scope === 'registered' }"
          :aria-selected="scope === 'registered'"
          @click="scope = 'registered'"
        >
          Подключённые
          <span class="tab-count">{{ registeredRows.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="scope-tab"
          :class="{ active: scope === 'catalog' }"
          :aria-selected="scope === 'catalog'"
          @click="scope = 'catalog'"
        >
          Каталог
          <span class="tab-count">{{ catalogOnlyRows.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="scope-tab"
          :class="{ active: scope === 'all' }"
          :aria-selected="scope === 'all'"
          @click="scope = 'all'"
        >
          Все
          <span class="tab-count">{{ allRows.length }}</span>
        </button>
      </div>
      <span v-else class="section-count">
        Подключено моделей: <strong>{{ registeredRows.length }}</strong>
      </span>

      <UiInline wrap :gap="2">
        <UiButton
          appearance="outline"
          tone="muted"
          size="sm"
          :active="manualOpen"
          @click="manualOpen = !manualOpen"
        >
          <ProjectorIcon name="plus" class="btn-icon" aria-hidden="true" />
          По ID
        </UiButton>
        <UiButton
          appearance="outline"
          size="sm"
          :busy="fetching"
          :disabled="!selected.url"
          @click="emit('refresh')"
        >
          <ProjectorIcon name="refresh-cw" class="btn-icon" aria-hidden="true" />
          {{ hasRemote ? "Обновить каталог" : "Загрузить каталог" }}
        </UiButton>
      </UiInline>
    </UiInline>

    <!-- Быстрое ручное добавление по ID -->
    <UiInline v-if="manualOpen || (!allRows.length && !fetching)" :gap="2" class="manual-bar">
      <UiControl
        v-model="manual"
        grow
        mono
        aria-label="Id модели"
        placeholder="Введите ID модели вручную (например, anthropic/claude-sonnet-4.5)"
        spellcheck="false"
        @keydown.enter.prevent="addManual"
      />
      <UiButton appearance="solid" size="sm" :disabled="!manual.trim()" @click="addManual">
        Добавить
      </UiButton>
    </UiInline>

    <!-- Предупреждения -->
    <UiMessage v-if="modelsError[selected.id]" tone="danger" size="xs" flush role="alert">
      {{ modelsError[selected.id] }}
    </UiMessage>
    <UiMessage v-if="duplicates" tone="danger" size="xs" flush>
      Имена моделей должны различаться: повторное имя при сохранении отбросится.
    </UiMessage>
    <UiMessage v-if="nonChatRegistered.length" tone="warning" size="xs" flush>
      В чате не работают: {{ nonChatRegistered.map((row) => row.alias).join(", ") }}. Это модели
      изображений, речи, видео или эмбеддингов — им место во вкладке «Медиа».
    </UiMessage>

    <!-- Поиск, сортировка и фильтры -->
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
          @click="toggleCapability(cap)"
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

        <button v-if="hasActiveFilters" type="button" class="reset-link" @click="resetFilters">
          сбросить
        </button>
      </UiInline>
    </UiStack>

    <!-- Список моделей -->
    <div v-if="visibleRows.length" class="list-frame">
      <UiScrollArea class="list-scroll">
        <ProviderModelRow
          v-for="row in visibleRows"
          :key="row.id"
          :row="row"
          :expanded="expandedId === row.id"
          @toggle="toggle(row, $event)"
          @expand="toggleExpand(row.id)"
          @rename="renameModel(selected.id, row.id, $event)"
          @context="setContext(row.id, $event)"
          @thinking="setModelThinking(selected.id, row.id, $event)"
          @price="(field, value) => setPrice(row.id, field, value)"
          @apply-catalog="applyCatalogMetadata(selected.id, row.id)"
        />
        <div v-if="remainingCount > 0" class="load-more">
          <UiButton appearance="quiet" tone="muted" size="sm" @click="visibleLimit += PAGE_SIZE">
            Показать ещё {{ Math.min(PAGE_SIZE, remainingCount) }} (осталось {{ remainingCount }})
          </UiButton>
        </div>
      </UiScrollArea>
    </div>

    <!-- Пустые состояния -->
    <div v-else-if="hasActiveFilters" class="empty-state">
      <UiHint>По текущим фильтрам моделей не найдено.</UiHint>
      <UiButton appearance="outline" size="sm" @click="resetFilters">Сбросить фильтры</UiButton>
    </div>
    <div v-else-if="scope === 'registered' && hasRemote" class="empty-state">
      <UiHint>У этого провайдера ещё нет подключённых моделей.</UiHint>
      <UiButton appearance="outline" size="sm" @click="scope = 'catalog'">
        Выбрать из каталога ({{ catalogOnlyRows.length }})
      </UiButton>
    </div>
    <UiHint v-else>
      Моделей нет: нажмите «Загрузить каталог» или введите ID модели выше. Нажмите на любую строку,
      чтобы открыть паспорт и тонкую настройку.
    </UiHint>
  </UiStack>
</template>

<style scoped>
.models-section {
  container-type: inline-size;
}

.section-count {
  color: var(--muted);
  font-size: var(--fs-xs);
}

.section-count strong {
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.scope-tabs {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: var(--bg-2);
  gap: 2px;
}

.scope-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: 0;
  border-radius: calc(var(--r-sm) - 2px);
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  cursor: pointer;
  transition:
    background var(--t-fast),
    color var(--t-fast);
}

.scope-tab:hover {
  color: var(--text);
}

.scope-tab.active {
  background: var(--active);
  color: var(--text);
  font-weight: 500;
}

.tab-count {
  padding: 0 5px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--line) 65%, transparent);
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  font-variant-numeric: tabular-nums;
}

.btn-icon {
  width: 14px;
  height: 14px;
}

.manual-bar {
  padding: var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--bg-2) 60%, transparent);
}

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

.list-frame {
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg-2) 35%, transparent);
  overflow: hidden;
}

.list-scroll {
  flex: none;
  max-height: min(56vh, 36rem);
}

.load-more {
  display: flex;
  justify-content: center;
  padding: var(--sp-2);
  border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--sp-2);
  padding: var(--sp-4);
  border: 1px dashed var(--line);
  border-radius: var(--r-md);
}
</style>
