import { balanceKinds } from "./balance-registry.ts";
import { providerUsageKinds } from "./usage-registry.ts";

/** Виды провайдеров, для которых есть читатели баланса и расхода. */
export function providerReaderKinds() {
  return {
    balanceKinds: balanceKinds(),
    usageKinds: providerUsageKinds(),
  };
}
