import { providerBalance, providerBalances } from "../../../modules/providers/index.ts";
import { recordProviderBalance } from "../../../modules/usage-analytics/index.ts";
import { defineRoute } from "../../../modules/api-route/index.ts";

export const routes = [
  defineRoute({
    method: "GET",
    path: "/api/providers/balance",
    handler: async ({ url }) => {
      const value = await providerBalance(url.searchParams.get("id")?.trim() || undefined);
      recordProviderBalance(value);
      return value;
    },
  }),
  defineRoute({
    method: "GET",
    path: "/api/providers/balances",
    handler: async () => {
      const wallets = await providerBalances();
      for (const value of wallets) recordProviderBalance(value);
      return { wallets, checkedAt: Date.now() };
    },
  }),
];
