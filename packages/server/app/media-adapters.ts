import { mediaAdapter, registerMediaAdapter, type MediaAdapter } from "../modules/media/index.ts";
import { openAiMediaAdapter } from "../modules/media-adapters/openai/index.ts";
import { openRouterMediaAdapter } from "../modules/media-adapters/openrouter/index.ts";
import { qwencloudAdapter } from "../modules/media-adapters/qwencloud/index.ts";
import { hotState } from "../modules/hot-state/index.ts";

const builtinDisposers = hotState(
  "projectorBuiltinMediaAdapters",
  () => new WeakMap<MediaAdapter, () => void>(),
);

/** Встроенные адаптеры: общий сервис не знает ни одного вида провайдера. */
export function registerBuiltinMediaAdapters(): void {
  for (const adapter of [qwencloudAdapter, openAiMediaAdapter, openRouterMediaAdapter]) {
    const existing = mediaAdapter(adapter.kind);
    if (existing) {
      const dispose = builtinDisposers.get(existing);
      if (!dispose) continue;
      if (existing === adapter) continue;
      dispose();
    }
    builtinDisposers.set(adapter, registerMediaAdapter(adapter));
  }
}

registerBuiltinMediaAdapters();
