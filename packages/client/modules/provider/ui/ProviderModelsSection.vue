<script setup lang="ts">
import { computed, ref, watch } from "vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiScrollArea from "../../../common/ui/UiScrollArea.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import { providerModelKindOf } from "@ai-projector/core/modules/providers/catalog/index.ts";
import type { ModelPrice, OpenAIProviderPublic, ProviderModelCapability } from "../model/types.ts";
import ProviderModelRow from "./ProviderModelRow.vue";
import ProviderModelsControls from "./ProviderModelsControls.vue";
import ProviderModelsFilters from "./ProviderModelsFilters.vue";
import { useProviders } from "../model/store.ts";
import {
  type ModelRow,
  type ModelSortKey,
  compareModelRows,
  isFreeModel,
  matchesModelFilter,
  modelFacts,
} from "../model/model-facts.ts";
import {
  MODEL_PAGE_SIZE as PAGE_SIZE,
  MODEL_QUICK_CAPABILITIES as QUICK_CAPABILITIES,
  type ProviderModelsScope as ViewScope,
} from "../model/models-view.ts";

const props = defineProps<{ selected: OpenAIProviderPublic }>();
const emit = defineEmits<{ refresh: [] }>();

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
    <ProviderModelsControls
      v-model:scope="scope"
      v-model:manual-open="manualOpen"
      v-model:manual="manual"
      :has-remote="hasRemote"
      :registered-count="registeredRows.length"
      :catalog-count="catalogOnlyRows.length"
      :all-count="allRows.length"
      :fetching="fetching"
      :url="selected.url"
      :show-manual="manualOpen || (!allRows.length && !fetching)"
      :models-error="modelsError[selected.id]"
      :duplicates="duplicates"
      :non-chat-aliases="nonChatRegistered.map((row) => row.alias)"
      @refresh="emit('refresh')"
      @add-manual="addManual"
    />

    <!-- Поиск, сортировка и фильтры -->
    <ProviderModelsFilters
      v-if="showToolbar"
      v-model:query="query"
      v-model:sort="sort"
      v-model:chat-only="chatOnly"
      v-model:free-only="freeOnly"
      v-model:selected-caps="selectedCaps"
      :show-toolbar="showToolbar"
      :has-non-chat="hasNonChat"
      :available-capabilities="availableCapabilities"
      :has-free="hasFree"
      :has-active-filters="hasActiveFilters"
      @toggle-capability="toggleCapability"
      @reset-filters="resetFilters"
    />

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
