import type {
  DecisionAnswerFor,
  DecisionBoxQuestion,
  DecisionCapabilities,
  DecisionChoiceQuestion,
  DecisionImageInput,
  DecisionJsonValue,
  DecisionPredicateQuestion,
  DecisionQuestion,
  DecisionQuestions,
  DecisionRequest,
  DecisionScoreQuestion,
  DecisionState,
  DecisionUsage,
} from "@ai-projector/core/modules/decisions/index.ts";
import type {
  DecisionAdapter,
  DecisionAdapterModel,
  DecisionAdapterResult,
  DecisionCatalogContext,
  DecisionProviderContext,
} from "../../decisions/index.ts";
import { HttpError } from "../../http/index.ts";

const CATALOG_TTL_MS = 60 * 60 * 1000;
const DEFAULT_OPENROUTER_DECISION_MODEL = "typesafe/jev-latest";

const KNOWN_OPENROUTER_DECISION_MODELS: readonly DecisionAdapterModel[] = [
  {
    id: "typesafe/jev-latest",
    title: "TypeSafe Jev (latest)",
    description: "Калиброванная System One decision-модель (predicate/choice/score/box).",
    capabilities: { native: true, images: {}, boxes: true },
  },
  {
    id: "cloudflare/clef",
    title: "Cloudflare Clef",
    description: "Мультимодальная открытая decision-модель (27B) с System One API.",
    capabilities: { native: true, images: {}, boxes: false },
  },
  {
    id: "cloudflare/clef-flash",
    title: "Cloudflare Clef Flash",
    description: "Быстрая decision-модель (9B) для маршрутизации и циклов агентов.",
    capabilities: { native: true, images: {}, boxes: false },
  },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Resolves OpenRouter's `/api/alpha/decisions` endpoint from the provider's configured URL. */
export function openRouterDecisionsUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new HttpError(400, "Некорректный адрес OpenRouter");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new HttpError(400, "Адрес провайдера должен быть http(s)");
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  const origin = `${parsed.protocol}//${parsed.host}`;
  if (!path) return `${origin}/api/alpha/decisions`;
  if (path.endsWith("/api/alpha/decisions")) return `${origin}${path}`;
  if (path.endsWith("/api/alpha")) return `${origin}${path}/decisions`;
  if (path.endsWith("/api/v1")) {
    return `${origin}${path.slice(0, -"/api/v1".length)}/api/alpha/decisions`;
  }
  return `${origin}${path}/decisions`;
}

function openRouterModelsUrl(url: string): string {
  const parsed = new URL(url.trim());
  const path = parsed.pathname.replace(/\/+$/, "");
  const base = `${parsed.protocol}//${parsed.host}${path || "/api/v1"}`;
  return `${base}/models`;
}

function imageDataUrl(image: DecisionImageInput): string {
  if (image.data.startsWith("data:")) return image.data;
  return `data:${image.mime};base64,${image.data}`;
}

function attachImagesToState(
  state: DecisionState,
  images: readonly DecisionImageInput[] | undefined,
): DecisionState {
  if (!images?.length) return state;
  const parts: DecisionJsonValue[] = images.map((img) => ({
    type: "image_url",
    image_url: {
      url: imageDataUrl(img),
      ...(img.detail ? { detail: img.detail } : {}),
    },
  }));
  if (Array.isArray(state)) return [...state, ...parts];
  if (typeof state === "string") return [state, ...parts];
  let key = "__projector_decision_images";
  for (let i = 1; Object.hasOwn(state, key); i++) {
    key = `__projector_decision_images_${i}`;
  }
  return { ...state, [key]: parts };
}

function encodeQuestion(question: DecisionQuestion): Record<string, unknown> {
  switch (question.type) {
    case "predicate":
      return {
        type: "noul",
        instructions: question.instructions,
        ...(question.criteria ? { criteria: question.criteria } : {}),
      };
    case "choice":
      return {
        type: "choice",
        instructions: question.instructions,
        criteria: question.choices,
      };
    case "score":
      return {
        type: "score",
        instructions: question.instructions,
        criteria: question.levels,
      };
    case "box":
      return {
        type: "box",
        instructions: question.instructions,
      };
  }
}

function decodeProbabilityMap(raw: unknown): Record<string, number> | undefined {
  if (!isRecord(raw)) return undefined;
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw)) {
    const num = finiteNumber(val);
    if (num === undefined) return undefined;
    result[key] = num;
  }
  return result;
}

function decodePredicate(
  raw: unknown,
  _q: DecisionPredicateQuestion,
): DecisionAnswerFor<DecisionPredicateQuestion> {
  if (!isRecord(raw)) return { type: "refused", reason: "Ответ predicate отсутствует" };
  const prob =
    raw.type === "noul"
      ? finiteNumber(raw.noul)
      : raw.type === "predicate"
        ? finiteNumber(raw.probability)
        : finiteNumber(raw.noul ?? raw.probability);
  if (prob === undefined) return { type: "refused", reason: "Некорректная вероятность predicate" };
  return { type: "predicate", probability: Math.max(0, Math.min(1, prob)) };
}

function decodeChoice<L extends string>(
  raw: unknown,
  q: DecisionChoiceQuestion<L>,
): DecisionAnswerFor<DecisionChoiceQuestion<L>> {
  if (!isRecord(raw)) return { type: "refused", reason: "Ответ choice отсутствует" };
  const choice =
    typeof raw.choice === "string" || typeof raw.choice === "boolean" ? String(raw.choice) : "";
  if (!Object.hasOwn(q.choices, choice)) {
    return { type: "refused", reason: `Неизвестный вариант choice: "${choice}"` };
  }
  const probabilities = decodeProbabilityMap(raw.probabilities);
  const confidence = finiteNumber(raw.confidence);
  if (!probabilities || confidence === undefined) {
    return { type: "refused", reason: "Некорректные вероятности choice" };
  }
  return {
    type: "choice",
    choice: choice as L,
    probabilities: probabilities as Record<L, number>,
    confidence: Math.max(0, Math.min(1, confidence)),
  };
}

function decodeScore(
  raw: unknown,
  _q: DecisionScoreQuestion,
): DecisionAnswerFor<DecisionScoreQuestion> {
  if (!isRecord(raw)) return { type: "refused", reason: "Ответ score отсутствует" };
  const score = finiteNumber(raw.score);
  const confidence = finiteNumber(raw.confidence);
  const probabilities = decodeProbabilityMap(raw.probabilities);
  if (score === undefined || confidence === undefined || !probabilities) {
    return { type: "refused", reason: "Некорректный ответ score" };
  }
  return {
    type: "score",
    score,
    probabilities,
    confidence: Math.max(0, Math.min(1, confidence)),
  };
}

function decodeBox(raw: unknown, _q: DecisionBoxQuestion): DecisionAnswerFor<DecisionBoxQuestion> {
  if (!isRecord(raw) || !isRecord(raw.box)) {
    return { type: "refused", reason: "Ответ box отсутствует" };
  }
  const top = finiteNumber(raw.box.top);
  const bottom = finiteNumber(raw.box.bottom);
  const left = finiteNumber(raw.box.left);
  const right = finiteNumber(raw.box.right);
  const confidence = finiteNumber(raw.confidence);
  if (
    top === undefined ||
    bottom === undefined ||
    left === undefined ||
    right === undefined ||
    confidence === undefined
  ) {
    return { type: "refused", reason: "Некорректные координаты box" };
  }
  return {
    type: "box",
    box: { top, bottom, left, right },
    confidence: Math.max(0, Math.min(1, confidence)),
  };
}

async function errorText(response: Response): Promise<string> {
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const err = isRecord(payload?.error) ? payload.error : null;
  return text(err?.message) || text(payload?.message) || `HTTP ${response.status}`;
}

function capabilitiesForModel(modelId: string): DecisionCapabilities {
  const lower = modelId.toLowerCase();
  const supportsBox = lower.includes("jev");
  return {
    native: true,
    images: {},
    boxes: supportsBox,
  };
}

const catalogCache = new Map<string, { at: number; models: DecisionAdapterModel[] }>();

function isDecisionCatalogRow(row: Record<string, unknown>): boolean {
  const id = text(row.id).toLowerCase();
  if (!id) return false;
  const arch = isRecord(row.architecture) ? row.architecture : null;
  const outputs = Array.isArray(arch?.output_modalities)
    ? arch.output_modalities.map((v) => text(v).toLowerCase())
    : [];
  if (outputs.includes("decisions") || outputs.includes("systemone")) return true;
  if (row.mode === "decisions") return true;
  return id.startsWith("typesafe/jev") || id.startsWith("cloudflare/clef");
}

async function fetchCatalogModels(ctx: DecisionCatalogContext): Promise<DecisionAdapterModel[]> {
  const url = openRouterModelsUrl(ctx.url);
  const cached = catalogCache.get(url);
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.models;

  const byId = new Map<string, DecisionAdapterModel>(
    KNOWN_OPENROUTER_DECISION_MODELS.map((m) => [m.id, m]),
  );

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...(ctx.apiKey ? { Authorization: `Bearer ${ctx.apiKey}` } : {}),
      },
      signal: ctx.signal,
    });
    if (response.ok) {
      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      const rows = Array.isArray(payload?.data) ? payload.data : [];
      for (const item of rows) {
        if (!isRecord(item) || !isDecisionCatalogRow(item)) continue;
        const id = text(item.id);
        byId.set(id, {
          id,
          title: text(item.name) || id,
          ...(text(item.description) ? { description: text(item.description) } : {}),
          capabilities: capabilitiesForModel(id),
        });
      }
    }
  } catch {
    // Keep known decision models if catalog discovery fails transiently.
  }

  const models = [...byId.values()];
  catalogCache.set(url, { at: Date.now(), models });
  return models;
}

/** OpenRouter Decisions adapter (`/api/alpha/decisions`, System One wire). */
export const openRouterDecisionAdapter: DecisionAdapter = {
  kind: "openrouter",
  requiresKey: true,
  defaultModel: DEFAULT_OPENROUTER_DECISION_MODEL,
  capabilities: capabilitiesForModel,
  listModels: fetchCatalogModels,

  async evaluate<Q extends DecisionQuestions>(
    ctx: DecisionProviderContext,
    request: DecisionRequest<Q>,
  ): Promise<DecisionAdapterResult<Q>> {
    const endpoint = openRouterDecisionsUrl(ctx.url);
    const wireQuestions: Record<string, unknown> = {};
    for (const [id, q] of Object.entries(request.questions)) {
      wireQuestions[id] = encodeQuestion(q);
    }

    const body = {
      model: ctx.model,
      state: attachImagesToState(request.state, request.images),
      questions: wireQuestions,
    };

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${ctx.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: ctx.signal,
    });

    if (!response.ok) {
      throw new HttpError(
        response.status >= 400 && response.status < 600 ? response.status : 502,
        `OpenRouter Decisions: ${await errorText(response)}`,
      );
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    if (!isRecord(payload) || !isRecord(payload.answers)) {
      throw new HttpError(502, "OpenRouter Decisions вернул некорректный ответ");
    }

    const answers = {} as { [K in keyof Q]: DecisionAnswerFor<Q[K]> };
    for (const [id, question] of Object.entries(request.questions)) {
      const raw = payload.answers[id];
      if (isRecord(raw) && raw.type === "refusal") {
        answers[id as keyof Q] = {
          type: "refused",
          reason: text(raw.reason) || "Модель отказалась отвечать на вопрос",
        } as DecisionAnswerFor<Q[keyof Q]>;
        continue;
      }
      if (question.type === "predicate") {
        answers[id as keyof Q] = decodePredicate(raw, question) as DecisionAnswerFor<Q[keyof Q]>;
      } else if (question.type === "choice") {
        answers[id as keyof Q] = decodeChoice(raw, question) as DecisionAnswerFor<Q[keyof Q]>;
      } else if (question.type === "score") {
        answers[id as keyof Q] = decodeScore(raw, question) as DecisionAnswerFor<Q[keyof Q]>;
      } else {
        answers[id as keyof Q] = decodeBox(raw, question) as DecisionAnswerFor<Q[keyof Q]>;
      }
    }

    const rawUsage = isRecord(payload.usage) ? payload.usage : {};
    const inputTokens = finiteNumber(rawUsage.input_tokens);
    const outputTokens = finiteNumber(rawUsage.output_tokens);
    const costUsd = finiteNumber(rawUsage.cost);
    const usage: DecisionUsage = {
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(inputTokens !== undefined || outputTokens !== undefined
        ? { totalTokens: (inputTokens ?? 0) + (outputTokens ?? 0) }
        : {}),
      ...(costUsd !== undefined ? { costUsd } : {}),
    };

    return {
      model: text(payload.model) || ctx.model,
      answers,
      usage,
    };
  },
};
