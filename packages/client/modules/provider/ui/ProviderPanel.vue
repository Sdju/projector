<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiControl from "../../../common/ui/UiControl.vue";
import UiField from "../../../common/ui/UiField.vue";
import UiFormGrid from "../../../common/ui/UiFormGrid.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { commandArgs, useCommandScope } from "../../../common/utilities/commands.ts";
import { providerKindExtra } from "../model/kind-extra.ts";
import { useProviders } from "../model/store.ts";
import { THINKING_STYLES } from "../model/presets.ts";
import { combineBalances, formatBalance } from "../model/format-balance.ts";
import type { OpenAIProviderPublic, ProviderKind, ThinkingStyle } from "../model/types.ts";
import ProviderAccountStats from "./ProviderAccountStats.vue";
import ProviderModelsSection from "./ProviderModelsSection.vue";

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
  balanceKeyDrafts,
  save,
  setActive,
  addProvider,
  removeProvider,
  setKeyDraft,
  setBalanceKeyDraft,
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

const preset = computed(() => presetFor(selected.value?.kind ?? "custom"));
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
  if (provider.kind === "local") return false;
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
commands.scope.registerCommand({
  id: "ide.providers.add",
  title: "Добавить провайдера",
  description:
    "Добавляет провайдера из пресета выбранного вида: встроенного или объявленного включённым плагином. Подставляет имя, адрес и модель; ключ вводится в форме, затем «сохранить».",
  arguments: { kind: "вид провайдера из списка доступных" },
  run: (value) => {
    const raw = commandArgs(value).kind;
    const kind = typeof raw === "string" ? raw : "custom";
    if (!kindOptions.value.some((item) => item.kind === kind))
      throw new Error("Неизвестный тип провайдера");
    return add(kind);
  },
});
commands.scope.registerCommand({
  id: "ide.providers.tab.select",
  title: "Переключить вкладку настроек провайдера",
  description: "Открывает нужную вкладку карточки провайдера: models, connection или account.",
  arguments: { tab: "models | connection | account" },
  enabled: () => Boolean(selected.value),
  run: (value) => {
    const tab = commandArgs(value).tab;
    if (tab === "models" || tab === "connection" || tab === "account") selectTab(tab);
  },
});
commands.scope.registerCommand({
  id: "ide.providers.models.refresh",
  title: "Загрузить список моделей провайдера",
  description:
    "Запрашивает у выбранного провайдера список моделей (GET /models по схеме OpenAI) и показывает их в карточке вместе с паспортом: окно контекста, тариф, возможности и описание. Модели регистрируются командой ide.providers.models.register.",
  enabled: () => Boolean(selected.value?.url),
  run: async () => {
    if (selected.value) await fetchModels(selected.value.id);
  },
});
commands.scope.registerCommand({
  id: "ide.providers.models.register",
  title: "Зарегистрировать модель провайдера",
  description:
    "Добавляет модель выбранного провайдера: model — id у провайдера, alias — имя, под которым её увидят агент и шлюз (по умолчанию тот же id). Если модель есть в паспорте провайдера, окно контекста и цена за 1 млн токенов заполняются сразу. Затем «сохранить».",
  arguments: { model: "id модели у провайдера", alias: "имя (необязательно)" },
  enabled: () => Boolean(selected.value),
  run: (value) => {
    const { model, alias } = commandArgs(value);
    if (!selected.value || typeof model !== "string" || !model.trim())
      throw new Error("Укажите model");
    registerModel(selected.value.id, model, typeof alias === "string" ? alias : "");
  },
});
commands.scope.registerCommand({
  id: "ide.providers.enabled.set",
  title: "Включить или выключить провайдера",
  description:
    "Включённый провайдер предлагает свои зарегистрированные модели агенту и шлюзу; включённых может быть сколько угодно. enabled: true | false. Затем «сохранить».",
  arguments: { enabled: "true | false" },
  enabled: () => Boolean(selected.value),
  run: (value) => {
    if (selected.value)
      patchProvider(selected.value.id, { enabled: String(commandArgs(value).enabled) !== "false" });
  },
});
commands.scope.registerCommand({
  id: "ide.providers.balance.refresh",
  title: "Обновить баланс провайдера",
  description:
    "Запрашивает баланс выбранного провайдера: DeepSeek, OpenRouter и виды, для которых включённый плагин зарегистрировал читатель.",
  enabled: () => hasBalance.value,
  run: async () => {
    if (selected.value) await loadBalance(selected.value.id);
  },
});
commands.scope.registerCommand({
  id: "ide.providers.usage.refresh",
  title: "Проверить расход провайдера",
  description:
    "Запрашивает расход и квоты выбранного провайдера, если для его вида зарегистрирован читатель. Это не остаток кошелька: читатель возвращает только то, что отдаёт провайдер.",
  enabled: () => hasUsage.value && !providerUsageBusy.value,
  run: async () => {
    if (selected.value) await loadUsage(selected.value.id);
  },
});

function keyDraft(): string {
  if (!selected.value) return "";
  return keyDrafts.value[selected.value.id] ?? "";
}

function balanceKeyDraft(): string {
  if (!selected.value) return "";
  return balanceKeyDrafts.value[selected.value.id] ?? "";
}
</script>

<template>
  <UiStack as="section" :gap="4">
    <UiMessage v-if="error" tone="danger" size="xs" flush role="alert">{{ error }}</UiMessage>

    <!-- Обзор всех провайдеров -->
    <template v-if="!selected">
      <div class="overview-stats">
        <div class="stat-tile">
          <span class="kicker">провайдеры</span>
          <strong>{{ enabledCount }} / {{ providers.length }}</strong>
          <span class="stat-sub">включено</span>
        </div>
        <div class="stat-tile">
          <span class="kicker">модели</span>
          <strong>{{ modelCount }}</strong>
          <span class="stat-sub">доступно агенту</span>
        </div>
        <div v-if="walletRows.length" class="stat-tile">
          <span class="kicker">все кошельки</span>
          <strong>{{ formatBalance(combined) }}</strong>
          <span class="stat-sub">{{ walletRows.length }} с балансом</span>
        </div>
      </div>

      <UiStack v-if="providers.length" :gap="2">
        <span class="kicker">подключённые провайдеры</span>
        <div class="provider-list">
          <button
            v-for="item in providers"
            :key="item.id"
            type="button"
            class="provider-card"
            :class="{ off: !item.enabled }"
            @click="emit('open', item.id)"
          >
            <UiStatusDot
              :tone="
                !item.enabled
                  ? 'muted'
                  : !item.url.trim() || item.models.length === 0
                    ? 'warning'
                    : 'success'
              "
            />
            <div class="provider-card-main">
              <span class="provider-card-name">{{ item.name.trim() || "без названия" }}</span>
              <span class="provider-card-meta">
                {{ providerKindLabel(item.kind) }} · моделей: {{ item.models.length }}
              </span>
            </div>
            <UiInline :gap="2" class="provider-card-right">
              <UiBadge v-if="item.id === activeProviderId" tone="info">по умолчанию</UiBadge>
              <span v-if="providerBalanceText(item.id)" class="provider-card-balance">
                {{ providerBalanceText(item.id) }}
              </span>
              <ProjectorIcon name="chevron-right" class="chevron-icon" aria-hidden="true" />
            </UiInline>
          </button>
        </div>
      </UiStack>
      <UiHint v-else>Провайдеров нет: добавьте первого с помощью кнопок ниже.</UiHint>

      <UiStack :gap="2">
        <span class="kicker">добавить провайдера</span>
        <UiInline wrap :gap="2">
          <UiButton
            v-for="info in kindOptions"
            :key="info.kind"
            size="sm"
            :title="info.title"
            @click="commands.run('ide.providers.add', { kind: info.kind })"
          >
            <ProjectorIcon name="plus" class="small-icon" aria-hidden="true" />
            {{ info.kind === "custom" ? "Другой API" : info.title.split(" ")[0] }}
          </UiButton>
        </UiInline>
        <UiHint>
          Включённых провайдеров может быть сколько угодно — агент выбирает любую их
          зарегистрированную модель.
        </UiHint>
      </UiStack>
    </template>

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
      <UiStack v-else-if="activeTab === 'connection'" :gap="4" class="connection-tab">
        <UiStack :gap="3" class="settings-card">
          <span class="kicker">основное и доступ</span>
          <UiFormGrid layout="wide-end">
            <UiField v-slot="{ control }" label="имя">
              <UiControl
                v-bind="control"
                aria-label="Имя провайдера"
                :value="selected.name"
                @input="
                  patchProvider(selected.id, { name: ($event.target as HTMLInputElement).value })
                "
              />
            </UiField>
            <UiField v-slot="{ control }" label="тип">
              <UiControl
                as="select"
                v-bind="control"
                aria-label="Тип провайдера"
                :value="selected.kind"
                @change="changeKind(($event.target as HTMLSelectElement).value as ProviderKind)"
              >
                <option v-for="info in shownKinds" :key="info.kind" :value="info.kind">
                  {{ info.title }}
                </option>
              </UiControl>
            </UiField>
          </UiFormGrid>

          <UiFormGrid layout="wide-end">
            <UiField v-slot="{ control }" label="url">
              <UiControl
                v-bind="control"
                aria-label="URL API"
                :value="selected.url"
                spellcheck="false"
                :disabled="preset.urlEditable === false"
                :placeholder="preset.urlPlaceholder || preset.url || 'https://…'"
                @input="
                  patchProvider(selected.id, { url: ($event.target as HTMLInputElement).value })
                "
              />
            </UiField>
            <UiField v-if="preset.auth !== 'oauth'" v-slot="{ control }" label="api key">
              <UiControl
                v-bind="control"
                aria-label="API key"
                :value="keyDraft()"
                type="password"
                autocomplete="off"
                :placeholder="
                  selected.hasApiKey ? 'сохранён — введите новый' : preset.keyPlaceholder
                "
                @input="setKeyDraft(selected.id, ($event.target as HTMLInputElement).value)"
              />
            </UiField>
            <UiField
              v-if="selected.kind === 'openrouter'"
              v-slot="{ control }"
              label="management key"
            >
              <UiControl
                v-bind="control"
                aria-label="OpenRouter management key"
                :value="balanceKeyDraft()"
                type="password"
                autocomplete="off"
                :placeholder="
                  selected.hasBalanceApiKey ? 'сохранён — введите новый' : 'для просмотра баланса'
                "
                @input="setBalanceKeyDraft(selected.id, ($event.target as HTMLInputElement).value)"
              />
            </UiField>
          </UiFormGrid>

          <UiHint v-if="preset.hint">{{ preset.hint }}</UiHint>
          <component :is="extra.component" v-if="extra" :provider="selected" />
        </UiStack>

        <UiStack :gap="3" class="settings-card">
          <span class="kicker">поведение запросов</span>
          <UiFormGrid layout="wide-end">
            <UiField v-slot="{ control }" label="размышление">
              <UiControl
                as="select"
                v-bind="control"
                aria-label="Способ включать размышление модели"
                :value="selected.thinkingStyle"
                @change="
                  patchProvider(selected.id, {
                    thinkingStyle: ($event.target as HTMLSelectElement).value as ThinkingStyle,
                  })
                "
              >
                <option v-for="item in THINKING_STYLES" :key="item.value" :value="item.value">
                  {{ item.label }}
                </option>
              </UiControl>
            </UiField>

            <UiField v-slot="{ control }" label="запасная модель">
              <UiControl
                as="select"
                v-bind="control"
                aria-label="Запасная модель при сбоях провайдера"
                :value="selected.fallbackModel ?? ''"
                @change="
                  patchProvider(selected.id, {
                    fallbackModel: ($event.target as HTMLSelectElement).value,
                  })
                "
              >
                <option value="">Нет</option>
                <option v-for="model in selected.models" :key="model.id" :value="model.alias">
                  {{ model.alias }}
                </option>
              </UiControl>
            </UiField>
          </UiFormGrid>
        </UiStack>

        <UiInline justify="between" wrap :gap="2" class="danger-zone">
          <div>
            <div class="danger-title">Удалить провайдера</div>
            <UiHint>Удалит провайдера и список его зарегистрированных моделей из настроек.</UiHint>
          </div>
          <UiButton tone="danger" size="sm" @click="remove(selected.id)">Удалить</UiButton>
        </UiInline>
      </UiStack>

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
.kicker {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.small-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.chevron-icon {
  width: 15px;
  height: 15px;
  color: var(--muted);
}

/* Overview */
.overview-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: var(--sp-2);
}

.stat-tile {
  display: grid;
  gap: 2px;
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg-2) 55%, transparent);
}

.stat-tile strong {
  font-size: var(--fs-md);
  font-variant-numeric: tabular-nums;
}

.stat-sub {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.provider-list {
  display: grid;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  overflow: hidden;
  background: color-mix(in srgb, var(--bg-2) 35%, transparent);
}

.provider-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  padding: var(--sp-2) var(--sp-3);
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: background var(--t-fast);
}

.provider-card:last-child {
  border-bottom: 0;
}

.provider-card:hover {
  background: var(--hover);
}

.provider-card.off {
  opacity: 0.65;
}

.provider-card-main {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.provider-card-name {
  font-size: var(--fs-sm);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.provider-card-meta {
  color: var(--muted);
  font-size: var(--fs-2xs);
}

.provider-card-balance {
  font-family: var(--mono);
  font-size: var(--fs-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-2);
}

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

/* Connection tab */
.settings-card {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg-2) 45%, transparent);
}

.danger-zone {
  padding: var(--sp-3);
  border: 1px solid color-mix(in srgb, var(--err) 30%, var(--line));
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--err) 5%, transparent);
}

.danger-title {
  font-size: var(--fs-xs);
  font-weight: 500;
  color: var(--text);
}
</style>
