import {
  hasBoxQuestions,
  validateDecisionQuestions,
  type DecisionAnswer,
  type DecisionAnswerFor,
  type DecisionCapabilities,
  type DecisionImageInput,
  type DecisionModelDescriptor,
  type DecisionQuestions,
  type DecisionResult,
  type DecisionUsage,
} from "@ai-projector/core/modules/decisions/index.ts";
import { HttpError } from "../http/index.ts";
import {
  envFallbackFromProcess,
  loadStoredProviders,
  resolveOpenAIProvider,
} from "../providers/index.ts";
import { recordMediaSpend } from "../spend/index.ts";
import { decisionCacheKey, hashDecisionState, sharedDecisionCache } from "./cache.ts";
import { evaluateViaChat } from "./chat-bridge.ts";
import { resolveDecisionTarget } from "./provider.ts";
import { decisionAdapter } from "./registry.ts";
import type { DecideOptions } from "./types.ts";

const DEFAULT_TIMEOUT_MS = 20_000;
const CHUNK_CONCURRENCY = 4;

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function assertImageBounds(
  images: readonly DecisionImageInput[] | undefined,
  capabilities: DecisionCapabilities,
): void {
  if (!images?.length) return;
  if (!capabilities.images) {
    throw new HttpError(400, "Выбранная decision-модель не поддерживает изображения");
  }
  const { maxCount, mimeTypes } = capabilities.images;
  if (maxCount !== undefined && images.length > maxCount) {
    throw new HttpError(400, `Слишком много изображений: ${images.length} (максимум ${maxCount})`);
  }
  if (mimeTypes?.length) {
    const allowed = new Set(mimeTypes.map((m) => m.toLowerCase()));
    for (const img of images) {
      if (!allowed.has(img.mime.toLowerCase())) {
        throw new HttpError(
          400,
          `Неподдерживаемый тип изображения для decision-модели: ${img.mime}`,
        );
      }
    }
  }
}

function assertBoxQuestions(
  questions: DecisionQuestions,
  images: readonly DecisionImageInput[] | undefined,
  capabilities: DecisionCapabilities,
): void {
  if (!hasBoxQuestions(questions)) return;
  if (!capabilities.boxes) {
    throw new HttpError(400, "Выбранная decision-модель не поддерживает вопросы типа box");
  }
  const count = images?.length ?? 0;
  for (const [id, q] of Object.entries(questions)) {
    if (q.type === "box" && (q.image < 0 || q.image >= count)) {
      throw new HttpError(
        400,
        `Вопрос box "${id}" ссылается на изображение #${q.image}, но передано ${count}`,
      );
    }
  }
}

function chunkEntries<T>(items: readonly T[], maxPerChunk: number | undefined): T[][] {
  if (!maxPerChunk || maxPerChunk <= 0 || items.length <= maxPerChunk) return [Array.from(items)];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += maxPerChunk) {
    chunks.push(items.slice(i, i + maxPerChunk));
  }
  return chunks;
}

function mergeUsage(target: DecisionUsage, delta: DecisionUsage): void {
  if (typeof delta.inputTokens === "number") {
    target.inputTokens = (target.inputTokens ?? 0) + delta.inputTokens;
  }
  if (typeof delta.outputTokens === "number") {
    target.outputTokens = (target.outputTokens ?? 0) + delta.outputTokens;
  }
  if (typeof delta.totalTokens === "number") {
    target.totalTokens = (target.totalTokens ?? 0) + delta.totalTokens;
  } else if (target.inputTokens !== undefined || target.outputTokens !== undefined) {
    target.totalTokens = (target.inputTokens ?? 0) + (target.outputTokens ?? 0);
  }
  if (typeof delta.costUsd === "number") {
    target.costUsd = (target.costUsd ?? 0) + delta.costUsd;
  }
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Evaluates a map of typed questions against one state using a native decision model
 * (e.g. OpenRouter Decisions: Jev, Clef) or a chat-model fallback.
 */
export async function decide<Q extends DecisionQuestions>(
  options: DecideOptions<Q>,
): Promise<DecisionResult<Q>> {
  const validationError = validateDecisionQuestions(options.questions);
  if (validationError) throw new HttpError(400, validationError);

  const scope = options.scope?.trim() || "decision";
  const useCache = options.cache !== false;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = combineSignal(options.signal, timeoutMs);

  const target = await resolveDecisionTarget(options);

  if (target.mode === "chat") {
    if (options.images?.length) {
      throw new HttpError(400, "Изображения в decision-запросе требуют нативную decision-модель");
    }
    if (hasBoxQuestions(options.questions)) {
      throw new HttpError(400, "Вопросы box требуют нативную decision-модель");
    }
    const chatResult = await evaluateViaChat({
      scope,
      selection: target.selection,
      explicit: options.explicit ?? true,
      state: options.state,
      questions: options.questions,
      signal,
    });
    return {
      answers: chatResult.answers,
      provider: chatResult.provider,
      model: chatResult.model,
      native: false,
      cachedQuestions: 0,
      usage: chatResult.usage,
    };
  }

  const { adapter, provider, model } = target;
  const capabilities = adapter.capabilities(model);
  assertImageBounds(options.images, capabilities);
  assertBoxQuestions(options.questions, options.images, capabilities);

  const stateHash = useCache ? hashDecisionState(options.state, options.images) : "";
  const answers = {} as { [K in keyof Q]: DecisionAnswerFor<Q[K]> };
  const pendingEntries: Array<[string, Q[string]]> = [];
  const cacheKeys = new Map<string, string>();
  let cachedQuestions = 0;

  for (const [id, question] of Object.entries(options.questions)) {
    if (useCache) {
      const key = decisionCacheKey(provider.id, model, stateHash, question);
      cacheKeys.set(id, key);
      const hit = sharedDecisionCache.get(key);
      if (hit) {
        answers[id as keyof Q] = hit as DecisionAnswerFor<Q[keyof Q]>;
        cachedQuestions += 1;
        continue;
      }
    }
    pendingEntries.push([id, question as Q[string]]);
  }

  const usage: DecisionUsage = {};
  let resolvedModel = model;

  if (pendingEntries.length > 0) {
    const chunks = chunkEntries(pendingEntries, capabilities.maxQuestions);
    const chunkResults = await runWithConcurrency(chunks, CHUNK_CONCURRENCY, async (chunk) => {
      const chunkQuestions = Object.fromEntries(chunk) as DecisionQuestions;
      return adapter.evaluate(
        {
          providerId: provider.id,
          name: provider.name,
          kind: provider.kind,
          url: provider.url,
          apiKey: provider.apiKey,
          model,
          signal,
        },
        {
          state: options.state,
          ...(options.images?.length ? { images: options.images } : {}),
          questions: chunkQuestions,
        },
      );
    });

    for (const chunkResult of chunkResults) {
      if (chunkResult.model) resolvedModel = chunkResult.model;
      mergeUsage(usage, chunkResult.usage);
      for (const [id, answer] of Object.entries(chunkResult.answers)) {
        answers[id as keyof Q] = answer as DecisionAnswerFor<Q[keyof Q]>;
        if (useCache) {
          const key = cacheKeys.get(id);
          if (key) sharedDecisionCache.set(key, answer as DecisionAnswer);
        }
      }
    }

    recordMediaSpend(
      scope,
      {
        usage: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        },
        ...(usage.costUsd !== undefined
          ? { cost: { amount: usage.costUsd, currency: "USD" } }
          : {}),
      },
      { provider: provider.id, model: resolvedModel },
    );
  }

  return {
    answers,
    provider: provider.id,
    model: resolvedModel,
    native: capabilities.native,
    cachedQuestions,
    usage,
  };
}

/** Lists available decision models across enabled providers (or one specific provider). */
export async function listDecisionModels(
  providerId?: string,
  signal?: AbortSignal,
): Promise<DecisionModelDescriptor[]> {
  const stored = await loadStoredProviders(envFallbackFromProcess());
  const candidates = stored.providers.filter(
    (p) => p.enabled && (!providerId || p.id === providerId),
  );
  const models: DecisionModelDescriptor[] = [];

  for (const candidate of candidates) {
    const adapter = decisionAdapter(candidate.kind);
    if (!adapter?.listModels) continue;
    const resolved = await resolveOpenAIProvider({ providerId: candidate.id });
    if (!resolved.url.trim()) continue;
    if (adapter.requiresKey && !resolved.apiKey) continue;
    const rows = await adapter.listModels({
      providerId: resolved.id,
      name: resolved.name,
      kind: resolved.kind,
      url: resolved.url,
      apiKey: resolved.apiKey,
      signal: combineSignal(signal, DEFAULT_TIMEOUT_MS),
    });
    for (const row of rows) {
      models.push({
        id: row.id,
        providerId: resolved.id,
        providerKind: resolved.kind,
        ...(row.title ? { title: row.title } : {}),
        ...(row.description ? { description: row.description } : {}),
        capabilities: row.capabilities,
      });
    }
  }

  return models;
}
