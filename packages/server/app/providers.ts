import {
  balanceResolver,
  providerKindDriver,
  providerUsageResolver,
  registerBalanceResolver,
  registerProviderKindDriver,
  registerProviderUsage,
  type ProviderBalanceResolver,
  type ProviderKindDriver,
  type ProviderUsageResolver,
} from "../modules/providers/index.ts";
import { chatgptProviderDriver } from "../modules/provider-kinds/chatgpt/index.ts";
import { customProviderDriver } from "../modules/provider-kinds/custom/index.ts";
import {
  deepseekBalanceResolver,
  deepseekProviderDriver,
} from "../modules/provider-kinds/deepseek/index.ts";
import { localProviderDriver } from "../modules/provider-kinds/local/index.ts";
import { opencodeGoProviderDriver } from "../modules/provider-kinds/opencode-go/index.ts";
import {
  openrouterBalanceResolver,
  openrouterProviderDriver,
} from "../modules/provider-kinds/openrouter/index.ts";
import {
  qwencloudProviderDriver,
  qwencloudUsageResolver,
} from "../modules/provider-kinds/qwencloud/index.ts";
import { opencodeGoUsageResolver } from "../modules/provider-kinds/opencode-go/index.ts";

const host = globalThis as typeof globalThis & {
  projectorBuiltinProviderDrivers?: WeakSet<ProviderKindDriver>;
  projectorBuiltinBalanceResolvers?: WeakSet<ProviderBalanceResolver>;
  projectorBuiltinUsageResolvers?: WeakSet<ProviderUsageResolver>;
};
const builtinDrivers = (host.projectorBuiltinProviderDrivers ??= new WeakSet());
const builtinBalances = (host.projectorBuiltinBalanceResolvers ??= new WeakSet());
const builtinUsages = (host.projectorBuiltinUsageResolvers ??= new WeakSet());

const DRIVERS: readonly ProviderKindDriver[] = [
  deepseekProviderDriver,
  openrouterProviderDriver,
  opencodeGoProviderDriver,
  qwencloudProviderDriver,
  chatgptProviderDriver,
  localProviderDriver,
  customProviderDriver,
];

const BALANCES: readonly ProviderBalanceResolver[] = [
  deepseekBalanceResolver,
  openrouterBalanceResolver,
];

const USAGES: readonly ProviderUsageResolver[] = [opencodeGoUsageResolver, qwencloudUsageResolver];

/**
 * Built-in provider kinds registered as one idempotent composition: drivers, balance readers and
 * usage readers. Re-evaluated on HMR, it replaces its own entries but never a test/plugin override.
 */
export function registerBuiltinProviders(): void {
  for (const driver of DRIVERS) {
    const existing = providerKindDriver(driver.kind);
    if (existing && !builtinDrivers.has(existing)) {
      // Keep an override (e.g. a test driver adding headers) but fill in contract methods it omits.
      registerProviderKindDriver({ ...driver, ...existing });
      continue;
    }
    registerProviderKindDriver(driver);
    builtinDrivers.add(driver);
  }
  for (const resolver of BALANCES) {
    const existing = balanceResolver(resolver.kind);
    if (existing && !builtinBalances.has(existing)) continue;
    registerBalanceResolver(resolver);
    builtinBalances.add(resolver);
  }
  for (const resolver of USAGES) {
    const existing = providerUsageResolver(resolver.kind);
    if (existing && !builtinUsages.has(existing)) continue;
    registerProviderUsage(resolver);
    builtinUsages.add(resolver);
  }
}
