import type {
  DecisionAnswer,
  DecisionAnswerFor,
  DecisionImageInput,
  DecisionQuestion,
  DecisionQuestions,
  DecisionState,
} from "@ai-projector/workflow-api";

export type {
  DecisionAnswer,
  DecisionAnswerFor,
  DecisionBoxAnswer,
  DecisionBoxEdges,
  DecisionBoxQuestion,
  DecisionChoiceAnswer,
  DecisionChoiceQuestion,
  DecisionImageInput,
  DecisionJsonValue,
  DecisionPredicateAnswer,
  DecisionPredicateQuestion,
  DecisionQuestion,
  DecisionQuestions,
  DecisionRefusedAnswer,
  DecisionScoreAnswer,
  DecisionScoreQuestion,
  DecisionState,
} from "@ai-projector/workflow-api";

export interface DecisionImageBounds {
  maxCount?: number;
  maxBytes?: number;
  mimeTypes?: readonly string[];
}

export interface DecisionCapabilities {
  /** `true` for native decision/System One endpoints; `false` for prompted chat fallbacks. */
  native: boolean;
  /** Maximum questions allowed in a single upstream request; larger batches are chunked. */
  maxQuestions?: number;
  /** Present when the adapter accepts separate image inputs alongside `state`. */
  images?: DecisionImageBounds;
  /** `true` when `box` questions are supported. */
  boxes?: boolean;
}

export interface DecisionModelDescriptor {
  id: string;
  providerId: string;
  providerKind: string;
  title?: string;
  description?: string;
  capabilities: DecisionCapabilities;
}

export interface DecisionUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}

export interface DecisionRequest<Q extends DecisionQuestions = DecisionQuestions> {
  state: DecisionState;
  images?: readonly DecisionImageInput[];
  questions: Q;
}

export interface DecisionResult<Q extends DecisionQuestions = DecisionQuestions> {
  answers: { [K in keyof Q]: DecisionAnswerFor<Q[K]> };
  provider: string;
  model: string;
  native: boolean;
  cachedQuestions: number;
  usage: DecisionUsage;
}

/** Validates that a question map is non-empty and structurally sound before sending upstream. */
export function validateDecisionQuestions(questions: DecisionQuestions): string | undefined {
  const entries = Object.entries(questions);
  if (entries.length === 0) return "Нужен хотя бы один вопрос для decision-модели";
  for (const [id, q] of entries) {
    if (!id.trim()) return "Идентификатор вопроса не может быть пустым";
    if (!q || typeof q !== "object") return `Некорректный вопрос "${id}"`;
    if (typeof q.instructions !== "string" || !q.instructions.trim()) {
      return `У вопроса "${id}" должна быть непустая инструкция`;
    }
    if (q.type === "choice") {
      const keys = Object.keys(q.choices ?? {});
      if (keys.length < 2) {
        return `Вопрос choice "${id}" должен содержать минимум 2 варианта`;
      }
    } else if (q.type === "score") {
      if (!Array.isArray(q.levels) || q.levels.length < 2) {
        return `Вопрос score "${id}" должен содержать минимум 2 уровня`;
      }
    } else if (q.type === "box") {
      if (!Number.isInteger(q.image) || q.image < 0) {
        return `Вопрос box "${id}" должен указывать корректный индекс изображения`;
      }
    } else if (q.type !== "predicate") {
      return `Неизвестный тип вопроса "${id}"`;
    }
  }
  return undefined;
}

/** Type guard for checking whether an answer was refused rather than answered. */
export function isRefusedDecision(
  answer: DecisionAnswer,
): answer is { type: "refused"; reason?: string } {
  return answer.type === "refused";
}

/** Checks whether a question set contains any `box` questions. */
export function hasBoxQuestions(questions: DecisionQuestions): boolean {
  return Object.values(questions).some((q: DecisionQuestion) => q.type === "box");
}
