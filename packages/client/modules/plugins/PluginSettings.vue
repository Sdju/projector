<script setup lang="ts">
import { computed } from "vue";
import UiButton from "../../common/ui/UiButton.vue";
import UiLoader from "../../common/ui/UiLoader.vue";
import UiMessage from "../../common/ui/UiMessage.vue";
import PluginCatalog from "./PluginCatalog.vue";
import PluginPackage from "./PluginPackage.vue";
import PluginSourcePreview from "./PluginSourcePreview.vue";
import { usePluginSettings } from "./model.ts";

const {
  catalog,
  selected,
  filtered,
  summary,
  runtimeDiagnostics,
  query,
  kind,
  mode,
  pageTab,
  installPath,
  installSource,
  sourcePreview,
  sourcePreviewBusy,
  marketplaceQuery,
  marketplaceResults,
  marketplaceBusy,
  marketplaceError,
  busy,
  error,
  status,
  commands,
} = usePluginSettings();
const sourcePreviewInstalled = computed(() => {
  const preview = sourcePreview.value;
  if (!preview || !catalog.value) return false;
  const id = preview.info?.id ?? preview.listing.name;
  const version = preview.info?.version ?? preview.listing.version;
  return catalog.value.plugins.some((item) => item.id === id && item.version === version);
});
</script>

<template>
  <section
    class="plugin-settings"
    @focusin="commands.scope.activate()"
    @pointerdown="commands.scope.activate()"
    @keydown="commands.keydown"
  >
    <UiLoader v-if="!catalog && busy" :padding="4">Загрузка локальных плагинов…</UiLoader>
    <UiMessage v-else-if="error && !catalog" tone="danger" variant="padded" role="alert">
      {{ error }}
      <UiButton size="sm" @click="commands.run('ide.plugins.refresh')">Повторить</UiButton>
    </UiMessage>
    <PluginSourcePreview
      v-else-if="sourcePreview"
      :listing="sourcePreview.listing"
      :preview="sourcePreview.preview"
      :info="sourcePreview.info"
      :loading="sourcePreview.loading"
      :preview-error="sourcePreview.error"
      :installed="sourcePreviewInstalled"
      :busy="busy"
      :error="error"
      :status="status"
      :commands="commands"
    />
    <PluginPackage
      v-else-if="selected"
      :selected="selected"
      :page-tab="pageTab"
      :runtime-diagnostics="runtimeDiagnostics"
      :busy="busy"
      :error="error"
      :status="status"
      :commands="commands"
    />
    <PluginCatalog
      v-else-if="catalog"
      :catalog="catalog"
      :filtered="filtered"
      :summary="summary"
      :query="query"
      :kind="kind"
      :mode="mode"
      :install-path="installPath"
      :install-source="installSource"
      :marketplace-query="marketplaceQuery"
      :marketplace-results="marketplaceResults"
      :marketplace-busy="marketplaceBusy || sourcePreviewBusy"
      :marketplace-error="marketplaceError"
      :busy="busy"
      :error="error"
      :status="status"
      :commands="commands"
      @update:query="query = $event"
      @update:install-path="installPath = $event"
      @update:install-source="installSource = $event"
      @update:marketplace-query="marketplaceQuery = $event"
    />
  </section>
</template>

<style scoped>
.plugin-settings {
  display: grid;
  gap: var(--sp-4);
}
</style>
