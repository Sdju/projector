import { expect, test } from "vite-plus/test";
import {
  providerKindDriver,
  registerProviderKindDriver,
} from "../modules/providers/kind-registry.ts";
import { balanceResolver, registerBalanceResolver } from "../modules/providers/balance-registry.ts";
import {
  providerUsageResolver,
  registerProviderUsage,
} from "../modules/providers/usage-registry.ts";

test("provider kind drivers survive a module reload", async () => {
  const reloaded = await import("../modules/providers/kind-registry.ts?provider-registry-hmr");
  const driver = { kind: "hmr-persist-kind", createModel: () => ({}) };
  const dispose = registerProviderKindDriver(driver);
  try {
    expect(reloaded.providerKindDriver("hmr-persist-kind")).toBe(driver);
    expect(providerKindDriver("hmr-persist-kind")).toBe(driver);
    dispose();
    expect(reloaded.providerKindDriver("hmr-persist-kind")).toBeUndefined();
  } finally {
    dispose();
  }
});

test("balance resolvers survive a module reload", async () => {
  const reloaded = await import("../modules/providers/balance-registry.ts?provider-registry-hmr");
  const reading = { status: "unsupported", entries: [], available: null, message: null };
  const resolver = { kind: "hmr-persist-balance", read: () => reading };
  const dispose = registerBalanceResolver(resolver);
  try {
    expect(reloaded.balanceResolver("hmr-persist-balance")).toBe(resolver);
    expect(balanceResolver("hmr-persist-balance")).toBe(resolver);
    dispose();
    expect(reloaded.balanceResolver("hmr-persist-balance")).toBeUndefined();
  } finally {
    dispose();
  }
});

test("usage resolvers survive a module reload", async () => {
  const reloaded = await import("../modules/providers/usage-registry.ts?provider-registry-hmr");
  const resolver = {
    kind: "hmr-persist-usage",
    read: () => ({
      status: "unavailable",
      period: null,
      currency: null,
      spend: null,
      quotas: [],
      plan: null,
      credits: null,
      checkedAt: Date.now(),
      message: null,
    }),
  };
  const dispose = registerProviderUsage(resolver);
  try {
    expect(reloaded.providerUsageResolver("hmr-persist-usage")).toBe(resolver);
    expect(providerUsageResolver("hmr-persist-usage")).toBe(resolver);
    dispose();
    expect(reloaded.providerUsageResolver("hmr-persist-usage")).toBeUndefined();
  } finally {
    dispose();
  }
});
