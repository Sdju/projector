<script setup lang="ts">
import UiMessage from "../../../common/ui/UiMessage.vue";
import UiStack from "../../../common/ui/UiStack.vue";
import UiInline from "../../../common/ui/UiInline.vue";
import UiHint from "../../../common/ui/UiHint.vue";
import UiLoader from "../../../common/ui/UiLoader.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import { formatAmount } from "../model/format-balance.ts";
import { resetCountdown } from "../../../common/utilities/reset-time.ts";
import type { ProviderBalance, ProviderUsage } from "../model/types.ts";

defineProps<{
  hasBalance: boolean;
  balance?: ProviderBalance;
  hasKey: boolean;
  hasUsage: boolean;
  providerUsage?: ProviderUsage;
  providerUsageBusy: boolean;
}>();
const emit = defineEmits<{ refreshBalance: []; refreshUsage: [] }>();
</script>

<template>
  <UiStack v-if="hasBalance" class="balance" :gap="1">
    <UiInline wrap justify="between">
      <span class="kicker">баланс</span>
      <UiButton appearance="outline" tone="muted" shape="chip" @click="emit('refreshBalance')">
        обновить
      </UiButton>
    </UiInline>
    <template v-if="balance?.status === 'ready'">
      <UiInline v-for="entry in balance.entries" :key="entry.currency" wrap :gap="3">
        <strong>{{ formatAmount(entry.currency, entry.total) }}</strong>
        <span class="meta">
          пополнено {{ formatAmount(entry.currency, entry.toppedUp) }} · подарочные
          {{ formatAmount(entry.currency, entry.granted) }}
        </span>
      </UiInline>
      <UiMessage v-if="balance.available === false" tone="danger" size="xs" flush>
        Провайдер сообщает, что средств для вызовов недостаточно.
      </UiMessage>
    </template>
    <UiLoader v-else-if="!balance?.message && hasKey" size="sm">загрузка…</UiLoader>
    <UiHint v-else>{{ balance?.message ?? "Сохраните ключ, чтобы увидеть баланс." }}</UiHint>
  </UiStack>
  <UiStack v-if="hasUsage" class="balance" :gap="1">
    <UiInline wrap justify="between">
      <span class="kicker">расход провайдера</span>
      <UiButton
        appearance="outline"
        tone="muted"
        shape="chip"
        :disabled="providerUsageBusy"
        @click="emit('refreshUsage')"
      >
        проверить
      </UiButton>
    </UiInline>
    <template v-if="providerUsage?.status === 'ready'">
      <template v-if="providerUsage.windows?.length">
        <UiInline v-if="providerUsage.plan" wrap :gap="2">
          <span class="meta">план</span><strong>{{ providerUsage.plan }}</strong>
        </UiInline>
        <UiInline v-for="item in providerUsage.windows" :key="item.name" wrap :gap="2">
          <strong>{{ item.label }}</strong>
          <span class="meta">
            {{ item.limited ? "исчерпано" : `осталось ${100 - item.usedPercent}%` }}
            · сброс {{ resetCountdown(item.resetsAt) }}
          </span>
        </UiInline>
      </template>
      <template v-else>
        <UiInline wrap :gap="3">
          <strong>{{
            providerUsage.spend ? `${providerUsage.currency ?? ""} ${providerUsage.spend}` : "—"
          }}</strong>
          <span v-if="providerUsage.period" class="meta">
            {{ providerUsage.period.from }} → {{ providerUsage.period.to }}
          </span>
        </UiInline>
        <UiInline v-if="providerUsage.plan" wrap :gap="2">
          <span class="meta">план</span><strong>{{ providerUsage.plan }}</strong>
          <span v-if="providerUsage.credits" class="meta">
            кредиты {{ providerUsage.credits.remaining }} / {{ providerUsage.credits.total }}
          </span>
        </UiInline>
        <UiInline
          v-for="item in providerUsage.quotas.slice(0, 4)"
          :key="item.modelId"
          wrap
          :gap="2"
        >
          <code>{{ item.modelId }}</code>
          <span class="meta">
            {{ item.remaining ?? "—" }} / {{ item.total ?? "—" }} {{ item.unit ?? "" }}
            <template v-if="item.percent !== null"> · {{ item.percent }}%</template>
          </span>
        </UiInline>
      </template>
      <UiHint>
        Это расход и квоты провайдера, не остаток кошелька. Источник зависит от вида провайдера.
      </UiHint>
      <UiHint v-if="providerUsage.message">{{ providerUsage.message }}</UiHint>
    </template>
    <UiLoader v-else-if="providerUsageBusy" size="sm">читаем расход…</UiLoader>
    <UiHint v-else>
      {{ providerUsage?.message ?? "Нажмите «проверить», чтобы прочитать расход провайдера." }}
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

.balance {
  padding: var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: color-mix(in srgb, var(--bg-2) 45%, transparent);
}

.meta {
  margin-left: auto;
  color: var(--muted);
  font-family: var(--mono);
  font-size: var(--fs-xs);
}
</style>
