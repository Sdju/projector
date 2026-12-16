<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { providerKindExtra } from "../model/kind-extra.ts";
import { useProviders } from "../model/store.ts";
import { DEFAULT_PROVIDER_KIND } from "../model/presets.ts";
import { combineBalances, formatBalance } from "../model/format-balance.ts";
import { registerProviderCommands } from "../model/commands.ts";
import type { OpenAIProviderPublic, ProviderKind } from "../model/types.ts";
import ProviderAccountStats from "./ProviderAccountStats.vue";
import ProviderModelsSection from "./ProviderModelsSection.vue";
import ProviderOverview from "./ProviderOverview.vue";
import ProviderConnectionTab from "./ProviderConnectionTab.vue";

/** The provider whose page the navigation opened. Without one, the section is the overview. */
const props = defineProps<{ providerId?: string }>();
/** Opening a provider goes through the navigation, so the page and its entry stay in step. */
const emit = defineEmits<{ open: [id: string | undefined] }>();

type ProviderTab = "models" | "connection" | "account";

const {
  providers,
  activeProviderId,
  error,
  saving,
  keyDrafts,
  save,
  setActive,
  addProvider,
  removeProvider,
  setKeyDraft,
  patchProvider,
  balances,
  usage,
  usageBusy,
  hasUsage: kindHasUsage,
  loadBalance,
  loadBalances,
  loadUsage,
  fetchModels,
  registerModel,
  kindOptions,
  presetFor,
  hasBalance: kindHasBalance,
} = useProviders();

const selected = computed(() => providers.value.find((item) => item.id === props.providerId));
const enabledCount = computed(() => providers.value.filter((item) => item.enabled).length);
const modelCount = computed(() =>
  providers.value.reduce((sum, item) => sum + (item.enabled ? item.models.length : 0), 0),
);

const preset = computed(() => presetFor(selected.value?.kind ?? ""));
const extra = computed(() => providerKindExtra(selected.value?.kind));
// A provider saved with a plugin kind stays editable after the plugin is disabled.
const shownKinds = computed(() => {
  const list = [...kindOptions.value];
  const kind = selected.value?.kind;
  if (kind && !list.some((item) => item.kind === kind))
    list.push({ kind, title: `${kind} · плагин выключен` });
  return list;
});
const balance = computed(() => (selected.value ? balances.value[selected.value.id] : undefined));
const hasBalance = computed(() => (selected.value ? kindHasBalance(selected.value.kind) : false));
const providerUsage = computed(() => (selected.value ? usage.value[selected.value.id] : undefined));
const providerUsageBusy = computed(() =>
  Boolean(selected.value && usageBusy.value[selected.value.id]),
);
const hasUsage = computed(() => (selected.value ? kindHasUsage(selected.value.kind) : false));
const hasAccountTab = computed(() => hasBalance.value || hasUsage.value);
const walletRows = computed(() =>
  providers.value.flatMap((provider) => {
    const value = balances.value[provider.id];
    return value?.status === "ready" ? [{ provider, value }] : [];
  }),
);
const combined = computed(() => combineBalances(walletRows.value.map((row) => row.value)));

function needsConnectionSetup(provider: OpenAIProviderPublic | undefined): boolean {
  if (!provider) return false;
  if (!provider.url.trim()) return true;
  const info = presetFor(provider.kind);
  if (info.auth === "oauth") return !provider.hasApiKey;
  if (info.requiresKey === false) return false;
  return !provider.hasApiKey && provider.models.length === 0;
}

const connectionWarning = computed(() => needsConnectionSetup(selected.value));

const activeTab = ref<ProviderTab>("models");
watch(
  () => props.providerId,
  () => {
    activeTab.value = needsConnectionSetup(selected.value) ? "connection" : "models";
  },
  { immediate: true },
);

watch(hasAccountTab, (available) => {
  if (!available && activeTab.value === "account") activeTab.value = "models";
});

onMounted(() => void loadBalances());

/** A new type brings the thinking dialect that suits it; the user can pick another afterwards. */
function changeKind(kind: ProviderKind): void {
  if (selected.value)
    patchProvider(selected.value.id, { kind, thinkingStyle: presetFor(kind).thinking });
}

function add(kind: ProviderKind): string {
  const id = addProvider(kind);
  emit("open", id);
  activeTab.value = "connection";
  return id;
}

function remove(id: string): void {
  removeProvider(id);
  emit("open", undefined);
}

function selectTab(tab: ProviderTab): void {
  if (tab === "account" && !hasAccountTab.value) return;
  activeTab.value = tab;
}

function providerBalanceText(id: string): string | undefined {
  const value = balances.value[id];
  return value?.status === "ready" ? formatBalance(value.entries) : undefined;
}

function providerKindLabel(kind: ProviderKind): string {
  return shownKinds.value.find((item) => item.kind === kind)?.title.split(" ")[0] ?? kind;
}

const commands = useCommandScope("provider-settings", () => ({
  surface: "settings",
  provider: props.providerId ?? null,
}));
registerProviderCommands(commands.scope, commandArgs, DEFAULT_PROVIDER_KIND, {
  selected: () => selected.value,
  kindOptions: () => kindOptions.value,
  hasBalance: () => hasBalance.value,
  hasUsage: () => hasUsage.value,
  providerUsageBusy: () => providerUsageBusy.value,
  selectTab,
  add,
  fetchModels,
  registerModel,
  patchProvider: (id, patch) => patchProvider(id, patch),
  loadBalance,
  loadUsage,
});

function keyDraft(): string {
  if (!selected.value) return "";
  return keyDrafts.value[selected.value.id] ?? "";
}
</script>

<template>
  <UiStack as="section" :gap="4">
    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <!-- Обзор всех провайдеров -->
    <ProviderOverview
      v-if="!selected"
      :providers="providers"
      :active-provider-id="activeProviderId ?? undefined"
      :enabled-count="enabledCount"
      :model-count="modelCount"
      :wallet-rows="walletRows"
      :combined="combined"
      :kind-options="kindOptions"
      :preset-for="presetFor"
      :provider-kind-label="providerKindLabel"
      :provider-balance-text="providerBalanceText"
      @open="emit('open', $event)"
      @add="commands.run('ide.providers.add', { kind: $event })"
    />

    <!-- Карточка выбранного провайдера -->
    <UiStack v-else class="provider-detail" :gap="3">
      <!-- Компактная шапка провайдера -->
      <header class="provider-header">
        <div class="header-identity">
          <UiInline wrap :gap="2">
            <UiStatusDot :tone="selected.enabled ? 'success' : 'muted'" />
            <h2 class="provider-title">{{ selected.name.trim() || "Без названия" }}</h2>
            <UiBadge mono>{{ providerKindLabel(selected.kind) }}</UiBadge>
            <UiBadge v-if="selected.id === activeProviderId" tone="info">по умолчанию</UiBadge>
            <button
              v-if="balance?.status === 'ready'"
              type="button"
              class="balance-chip"
              title="Открыть баланс и квоты"
              @click="commands.run('ide.providers.tab.select', { tab: 'account' })"
            >
              <ProjectorIcon name="wallet" class="small-icon" aria-hidden="true" />
              {{ formatBalance(balance.entries) }}
            </button>
          </UiInline>
        </div>

        <UiInline wrap :gap="2" class="header-actions">
          <label class="switch">
            <UiControl
              type="checkbox"
              :model-value="selected.enabled"
              @update:model-value="
                commands.run('ide.providers.enabled.set', { enabled: Boolean($event) })
              "
            />
            включён
          </label>
          <UiButton
            v-if="selected.id !== activeProviderId"
            appearance="outline"
            tone="muted"
            size="sm"
            title="Провайдер по умолчанию: его баланс в статусной строке и модель, если выбранной нет"
            @click="setActive(selected.id)"
          >
            по умолчанию
          </UiButton>
          <UiButton appearance="solid" size="sm" :disabled="saving" @click="save">
            {{ saving ? "…" : "Сохранить" }}
          </UiButton>
        </UiInline>
      </header>

      <!-- Навигация по вкладкам провайдера -->
      <div class="provider-tabs" role="tablist" aria-label="Разделы провайдера">
        <button
          type="button"
          role="tab"
          class="provider-tab"
          :class="{ active: activeTab === 'models' }"
          :aria-selected="activeTab === 'models'"
          @click="commands.run('ide.providers.tab.select', { tab: 'models' })"
        >
          <ProjectorIcon name="cpu" class="small-icon" aria-hidden="true" />
          Модели
          <span class="tab-pill">{{ selected.models.length }}</span>
        </button>

        <button
          type="button"
          role="tab"
          class="provider-tab"
          :class="{ active: activeTab === 'connection' }"
          :aria-selected="activeTab === 'connection'"
          @click="commands.run('ide.providers.tab.select', { tab: 'connection' })"
        >
          <ProjectorIcon name="sliders-horizontal" class="small-icon" aria-hidden="true" />
          Подключение
          <span
            v-if="connectionWarning"
            class="warn-dot"
            title="Нужно завершить настройку подключения"
          />
        </button>

        <button
          v-if="hasAccountTab"
          type="button"
          role="tab"
          class="provider-tab"
          :class="{ active: activeTab === 'account' }"
          :aria-selected="activeTab === 'account'"
          @click="commands.run('ide.providers.tab.select', { tab: 'account' })"
        >
          <ProjectorIcon name="wallet" class="small-icon" aria-hidden="true" />
          Баланс и квоты
        </button>
      </div>

      <!-- Вкладка 1: Модели -->
      <ProviderModelsSection
        v-if="activeTab === 'models'"
        :selected="selected"
        @refresh="commands.run('ide.providers.models.refresh')"
      />

      <!-- Вкладка 2: Подключение и параметры -->
      <ProviderConnectionTab
        v-else-if="activeTab === 'connection'"
        :selected="selected"
        :shown-kinds="shownKinds"
        :preset="preset"
        :extra="extra"
        :key-draft="keyDraft"
        :set-key-draft="setKeyDraft"
        :patch-provider="patchProvider"
        :change-kind="changeKind"
        :remove="remove"
      />

      <!-- Вкладка 3: Баланс и квоты -->
      <ProviderAccountStats
        v-else-if="activeTab === 'account'"
        :has-balance="hasBalance"
        :balance="balance"
        :has-key="!!(selected.hasApiKey || selected.hasBalanceApiKey)"
        :has-usage="hasUsage"
        :provider-usage="providerUsage"
        :provider-usage-busy="providerUsageBusy"
        @refresh-balance="commands.run('ide.providers.balance.refresh')"
        @refresh-usage="commands.run('ide.providers.usage.refresh')"
      />
    </UiStack>
  </UiStack>
</template>

<style scoped>
/* Detail header */
.provider-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2) var(--sp-3);
  padding-bottom: var(--sp-2);
  border-bottom: 1px solid var(--line);
}

.header-identity {
  min-width: 0;
}

.provider-title {
  margin: 0;
  font-size: var(--fs-md);
  font-weight: 600;
  line-height: 1.25;
}

.balance-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--bg-2) 70%, transparent);
  color: var(--text-2);
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    border-color var(--t-fast),
    color var(--t-fast);
}

.balance-chip:hover {
  border-color: var(--line-strong);
  color: var(--text);
}

.switch {
  display: inline-flex;
  gap: var(--sp-1);
  align-items: center;
  font-size: var(--fs-xs);
  color: var(--text-2);
  cursor: pointer;
}

/* Tabs */
.provider-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--line);
}

.provider-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  background: transparent;
  color: var(--muted);
  font-size: var(--fs-xs);
  cursor: pointer;
  transition:
    color var(--t-fast),
    border-color var(--t-fast);
}

.provider-tab:hover {
  color: var(--text);
}

.provider-tab.active {
  color: var(--text);
  font-weight: 500;
  border-bottom-color: var(--accent);
}

.tab-pill {
  padding: 0 6px;
  border-radius: var(--r-full);
  background: color-mix(in srgb, var(--line) 65%, transparent);
  font-family: var(--mono);
  font-size: var(--fs-2xs);
  font-variant-numeric: tabular-nums;
}

.warn-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--warn);
}
</style>
