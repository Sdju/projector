import { HttpError } from "../http/index.ts";
import type { StoredOpenAIProvider } from "./types.ts";

/**
 * A route candidate is exact: empty, unknown, disabled and unconfigured providers never fall
 * through to the active provider.
 */
export function strictProviderCandidate(
  providers: readonly StoredOpenAIProvider[],
  requested: string,
  model?: string,
): StoredOpenAIProvider {
  const id = requested.trim();
  if (!id) throw new HttpError(409, "У кандидата не указан провайдер");
  const exact = providers.find((item) => item.id === id);
  if (!exact) throw new HttpError(409, `Провайдер «${id}» недоступен`);
  if (!exact.enabled) throw new HttpError(409, `Провайдер «${exact.name}» отключён`);
  if (!exact.url.trim()) {
    throw new HttpError(409, `У провайдера «${exact.name}» не задан адрес`);
  }
  const wanted = model?.trim();
  if (wanted && !exact.models.some((item) => item.alias === wanted)) {
    throw new HttpError(409, `Модель «${wanted}» недоступна у «${exact.name}»`);
  }
  return exact;
}
