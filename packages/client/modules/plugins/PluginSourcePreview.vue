<script setup lang="ts">
import { computed } from "vue";
import UiBadge from "../../common/ui/UiBadge.vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiInline from "../../common/ui/UiInline.vue";
import UiLoader from "../../common/ui/UiLoader.vue";
import UiMessage from "../../common/ui/UiMessage.vue";
import { MarkdownView } from "../markdown/index.ts";
import type { PluginInfo, PluginSearchResult, PluginSourcePreview } from "./client.ts";
import PluginFeatures from "./PluginFeatures.vue";

const props = defineProps<{
  listing: PluginSearchResult;
  preview?: PluginSourcePreview;
  info?: PluginInfo;
  loading: boolean;
  previewError: string;
  installed: boolean;
  busy: boolean;
  error: string;
  status: string;
  commands: { run: (id: string, args?: unknown) => void };
}>();
const command = computed(() =>
  props.listing.build ? "ide.plugins.install.source.build" : "ide.plugins.install.source",
);
</script>

<template>
  <section class="source-preview">
    <UiInline align="center" wrap>
      <UiButton size="sm" :disabled="busy" @click="commands.run('ide.plugins.preview.close')">
        ← Каталог
      </UiButton>
      <UiButton
        :appearance="installed ? undefined : 'solid'"
        :disabled="busy || installed"
        :title="
          listing.build && !installed
            ? 'Установить зависимости, выполнить projector.build и включить результат с доверием'
            : undefined
        "
        @click="commands.run(command, { source: listing.source })"
      >
        {{ installed ? "Установлен" : listing.build ? "Собрать и установить" : "Установить" }}
      </UiButton>
    </UiInline>
    <UiMessage v-if="error" tone="danger" role="alert">{{ error }}</UiMessage>
    <UiMessage v-else-if="status" tone="muted" role="status">{{ status }}</UiMessage>
    <header>
      <h2>{{ info?.id || listing.name }}</h2>
      <p>{{ info?.description || listing.description || "Без описания" }}</p>
      <UiInline wrap :gap="1">
        <UiBadge mono>v{{ info?.version || listing.version }}</UiBadge>
        <UiBadge tone="neutral">
          {{ listing.official ? "Официальный" : "Пользовательский" }}
        </UiBadge>
      </UiInline>
      <p class="source"><code>{{ listing.source }}</code></p>
    </header>
    <UiLoader v-if="loading" :padding="3">Загрузка описания и возможностей…</UiLoader>
    <UiMessage v-else-if="previewError" tone="danger" variant="padded" role="alert">
      {{ previewError }}
      <UiButton size="sm" @click="commands.run('ide.plugins.preview', { source: listing.source })">
        Повторить
      </UiButton>
    </UiMessage>
    <template v-else-if="preview && info">
      <section>
        <h3>Возможности</h3>
        <PluginFeatures :selected="info" :busy="busy" status="" :commands="commands" />
      </section>
      <section>
        <h3>Описание</h3>
        <MarkdownView v-if="preview.readme" :text="preview.readme" />
        <p v-else class="missing">Пакет не содержит README.md в корне.</p>
      </section>
    </template>
  </section>
</template>

<style scoped>
.source-preview {
  display: grid;
  gap: var(--sp-4);
}
header,
section {
  display: grid;
  gap: var(--sp-2);
}
h2,
h3,
p {
  margin: 0;
}
header > p,
.missing {
  color: var(--muted);
}
.source {
  overflow-wrap: anywhere;
  font-size: var(--fs-xs);
}
</style>
