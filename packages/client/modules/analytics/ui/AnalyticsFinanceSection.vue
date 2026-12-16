<script setup lang="ts">
import type { ProviderSpend } from "@ai-projector/core/modules/usage-analytics/index.ts";
import UiCard from "../../../common/ui/UiCard.vue";
import { countRu } from "../../../common/utilities/plural.ts";
import { formatMoney } from "../model/format.ts";
import type { WalletTotal } from "../model/rows.ts";
import ProviderBalanceCard from "./ProviderBalanceCard.vue";

defineProps<{ providerRows: ProviderSpend[]; providerTotals: WalletTotal[] }>();
</script>

<template>
  <div class="section-content">
    <UiCard v-if="providerRows.length" appearance="frame" class="wide" as="section">
      <header class="card-head">
        <h4>Кошельки</h4>
        <span>общий остаток и каждый провайдер отдельно</span>
      </header>
      <div class="wallet-totals">
        <div v-for="total in providerTotals" :key="total.currency" class="wallet-total">
          <span class="wallet-caption">все кошельки · {{ total.currency }}</span>
          <strong>{{
            total.total === null ? "—" : formatMoney(total.total, total.currency)
          }}</strong>
          <span class="wallet-note"
            >потрачено {{ formatMoney(total.spent, total.currency) }} ·
            {{ countRu(total.wallets, "кошелёк", "кошелька", "кошельков")
            }}<template v-if="total.unknown"> · {{ total.unknown }} без баланса</template></span
          >
        </div>
      </div>
      <div class="providers">
        <ProviderBalanceCard
          v-for="entry in providerRows"
          :key="`${entry.provider}:${entry.currency}`"
          :entry="entry"
        />
      </div>
    </UiCard>
  </div>
</template>

<style scoped>
.section-content {
  display: grid;
  gap: var(--sp-3);
}
.card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-3);
}
.card-head h4 {
  margin: 0;
  color: var(--text);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.card-head span {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.wide {
  grid-column: 1 / -1;
}
.task-note {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-2xs);
  line-height: 1.4;
}
.wallet-totals {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-4);
  padding-bottom: var(--sp-2);
  border-bottom: 1px solid var(--line);
}
.wallet-total {
  display: grid;
  gap: 2px;
}
.wallet-total strong {
  color: var(--text);
  font-size: 22px;
  font-weight: 600;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.wallet-caption,
.wallet-note {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.providers {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: var(--sp-4);
}
</style>
