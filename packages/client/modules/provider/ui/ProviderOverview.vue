<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiBadge from "../../../common/ui/UiBadge.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import UiStatusDot from "../../../common/ui/UiStatusDot.vue";
import { formatBalance } from "../model/format-balance.ts";
import type {
  OpenAIProviderPublic,
  ProviderBalance,
  ProviderBalanceEntry,
  ProviderKindInfo,
} from "../model/types.ts";
import type { ProviderPreset } from "../model/presets.ts";

defineProps<{
  providers: OpenAIProviderPublic[];
  activeProviderId?: string;
  enabledCount: number;
  modelCount: number;
  walletRows: { provider: OpenAIProviderPublic; value: ProviderBalance }[];
  combined: ProviderBalanceEntry[];
  kindOptions: ProviderKindInfo[];
  presetFor: (kind: string) => ProviderPreset;
  providerKindLabel: (kind: string) => string;
  providerBalanceText: (id: string) => string | undefined;
}>();
const emit = defineEmits<{ open: [id: string]; add: [kind: string] }>();
</script>

<template>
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
        @click="emit('add', info.kind)"
      >
        <ProjectorIcon name="plus" class="small-icon" aria-hidden="true" />
        {{ presetFor(info.kind).buttonLabel ?? info.title.split(" ")[0] }}
      </UiButton>
    </UiInline>
    <UiHint>
      Включённых провайдеров может быть сколько угодно — агент выбирает любую их зарегистрированную
      модель.
    </UiHint>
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
</style>
