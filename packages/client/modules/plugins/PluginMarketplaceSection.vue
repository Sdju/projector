<script setup lang="ts">
import { useId } from "vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiControl from "../../common/ui/UiControl.vue";
import UiEmpty from "../../common/ui/UiEmpty.vue";
import UiLoader from "../../common/ui/UiLoader.vue";
import UiMessage from "../../common/ui/UiMessage.vue";
import UiSettingsGroup from "../../common/ui/UiSettingsGroup.vue";
import type { PluginCatalog, PluginSearchResult } from "./client.ts";

const props = defineProps<{
  catalog: PluginCatalog;
  query: string;
  results: PluginSearchResult[];
  searching: boolean;
  error: string;
  busy: boolean;
  commands: { run: (id: string, args?: unknown) => void };
}>();
const emit = defineEmits<{ "update:query": [value: string] }>();
const marketplaceId = useId();

function installed(plugin: PluginSearchResult) {
  return props.catalog.plugins.some(
    (item) => item.id === plugin.name && item.version === plugin.version,
  );
}
</script>

<template>
  <UiSettingsGroup
    icon="puzzle"
    title="Каталог плагинов"
    hint="Официальные из Sdju/projector/plugins и @ai-projector; пользовательские — npm keyword projector-plugin."
  >
    <form class="marketplace-search" @submit.prevent="commands.run('ide.plugins.search')">
      <UiControl
        :id="marketplaceId"
        :model-value="query"
        type="search"
        grow
        placeholder="Найти в каталоге npm"
        aria-label="Поиск в каталоге npm"
        :disabled="searching"
        @update:model-value="emit('update:query', String($event))"
      />
      <UiButton type="submit" :disabled="searching">Найти</UiButton>
    </form>
    <UiMessage v-if="error" tone="danger" role="status">
      {{ error }}
    </UiMessage>
    <UiLoader v-else-if="searching && !results.length" :padding="2">
      Загрузка каталога плагинов…
    </UiLoader>
    <UiEmpty v-else-if="!searching && !results.length">
      Пакеты не найдены. Для публикации пользовательского плагина добавьте keyword projector-plugin.
    </UiEmpty>
    <ul v-if="results.length" class="plugin-list marketplace-list" aria-label="Плагины npm">
      <li v-for="plugin in results" :key="plugin.name">
        <article class="plugin-row">
          <button
            type="button"
            class="marketplace-copy"
            :disabled="searching"
            @click="commands.run('ide.plugins.preview', { source: plugin.source })"
          >
            <strong>
              {{ plugin.name }}
              <span class="publisher" :class="{ official: plugin.official }">
                {{ plugin.official ? "Официальный" : "Пользовательский" }}
              </span>
            </strong>
            <span>{{ plugin.description || "Без описания" }}</span>
          </button>
          <code>v{{ plugin.version }}</code>
          <UiButton
            size="sm"
            :appearance="installed(plugin) ? undefined : 'solid'"
            :disabled="busy || installed(plugin)"
            :title="
              plugin.build && !installed(plugin)
                ? 'Установить зависимости, выполнить projector.build и включить результат с доверием'
                : undefined
            "
            @click="
              commands.run(
                plugin.build ? 'ide.plugins.install.source.build' : 'ide.plugins.install.source',
                { source: plugin.source },
              )
            "
          >
            {{
              installed(plugin)
                ? "Установлен"
                : plugin.build
                  ? "Собрать и установить"
                  : "Установить"
            }}
          </UiButton>
        </article>
      </li>
    </ul>
  </UiSettingsGroup>
</template>

<style scoped>
.marketplace-search {
  display: flex;
  gap: var(--sp-2);
  margin-bottom: var(--sp-3);
}
.marketplace-list {
  margin-top: var(--sp-3);
}
.marketplace-copy {
  display: grid;
  color: var(--text);
  text-align: left;
  gap: var(--sp-1);
  flex: 1;
  min-width: 0;
}
.marketplace-copy > strong,
.marketplace-copy > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.marketplace-copy > span {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.publisher {
  margin-left: var(--sp-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: 400;
}
.publisher.official {
  color: var(--accent);
}
</style>
