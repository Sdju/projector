import { providerUsageResolver, registerProviderUsage } from "../modules/providers/index.ts";
import { opencodeGoUsageResolver } from "../modules/provider-opencode-go/index.ts";
import { qwencloudUsageResolver } from "../modules/provider-qwencloud/index.ts";

// HMR reloads this composition module; registration must stay idempotent.
if (!providerUsageResolver(qwencloudUsageResolver.kind))
  registerProviderUsage(qwencloudUsageResolver);
if (!providerUsageResolver(opencodeGoUsageResolver.kind))
  registerProviderUsage(opencodeGoUsageResolver);
