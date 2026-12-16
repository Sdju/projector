import type { ProviderKind } from "@ai-projector/core/modules/providers/kinds/index.ts";
import {
  isBuiltinProviderKind,
  isProviderKind,
} from "@ai-projector/core/modules/providers/kinds/index.ts";
export { BUILTIN_PROVIDER_KINDS } from "@ai-projector/core/modules/providers/kinds/index.ts";
import { providerKindDrivers } from "./kind-registry.ts";

export { isBuiltinProviderKind, isProviderKind };
export type {
  BuiltinProviderKind,
  ProviderKind,
} from "@ai-projector/core/modules/providers/kinds/index.ts";

/** Kind of a provider saved before kinds existed, guessed from its URL by registered drivers. */
export function inferProviderKind(url: string): ProviderKind {
  const value = url.trim().toLowerCase();
  if (!value) return "custom";
  for (const driver of providerKindDrivers()) {
    if (driver.matchUrl?.(value)) return driver.kind;
  }
  return "custom";
}
