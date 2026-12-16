<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import type { ProviderModelsScope } from "../model/models-view.ts";

defineProps<{
  hasRemote: boolean;
  registeredCount: number;
  catalogCount: number;
  allCount: number;
  fetching: boolean;
  url: string;
  showManual: boolean;
  modelsError?: string;
  duplicates: boolean;
  nonChatAliases: string[];
}>();
const emit = defineEmits<{ refresh: []; addManual: [] }>();
const scope = defineModel<ProviderModelsScope>("scope", { required: true });
const manualOpen = defineModel<boolean>("manualOpen", { required: true });
const manual = defineModel<string>("manual", { required: true });
</script>

<template>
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
        <span class="tab-count">{{ registeredCount }}</span>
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
        <span class="tab-count">{{ catalogCount }}</span>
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
        <span class="tab-count">{{ allCount }}</span>
      </button>
    </div>
    <span v-else class="section-count">
      Подключено моделей: <strong>{{ registeredCount }}</strong>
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
        :disabled="!url"
        @click="emit('refresh')"
      >
        <ProjectorIcon name="refresh-cw" class="btn-icon" aria-hidden="true" />
        {{ hasRemote ? "Обновить каталог" : "Загрузить каталог" }}
      </UiButton>
    </UiInline>
  </UiInline>

  <!-- Быстрое ручное добавление по ID -->
  <UiInline v-if="manualOpen || (!allCount && !fetching)" :gap="2" class="manual-bar">
    <UiControl
      v-model="manual"
      grow
      mono
      aria-label="Id модели"
      placeholder="Введите ID модели вручную (например, anthropic/claude-sonnet-4.5)"
      spellcheck="false"
      @keydown.enter.prevent="emit('addManual')"
    />
    <UiButton appearance="solid" size="sm" :disabled="!manual.trim()" @click="emit('addManual')">
      Добавить
    </UiButton>
  </UiInline>

  <!-- Предупреждения -->
  <UiMessage v-if="modelsError" tone="danger" size="xs" flush role="alert">
    {{ modelsError }}
  </UiMessage>
  <UiMessage v-if="duplicates" tone="danger" size="xs" flush>
    Имена моделей должны различаться: повторное имя при сохранении отбросится.
  </UiMessage>
  <UiMessage v-if="nonChatAliases.length" tone="warning" size="xs" flush>
    В чате не работают: {{ nonChatAliases.join(", ") }}. Это модели изображений, речи, видео или
    эмбеддингов — им место во вкладке «Медиа».
  </UiMessage>
</template>

<style scoped>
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
</style>
