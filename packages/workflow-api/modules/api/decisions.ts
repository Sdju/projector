/** JSON-compatible value accepted in a decision state. */
export type DecisionJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly DecisionJsonValue[]
  | { readonly [key: string]: DecisionJsonValue };

/** The evidence evaluated by a decision model: plain text, a JSON object, or an array. */
export type DecisionState =
  | string
  | { readonly [key: string]: DecisionJsonValue }
  | readonly DecisionJsonValue[];

/** An image evaluated alongside the decision state. */
export interface DecisionImageInput {
  /** Base64 payload (without data URL prefix) or a `data:` URL. */
  data: string;
  mime: string;
  detail?: "low" | "high" | "auto";
}

/** Probability (0..1) that a yes/no condition holds about the state. */
export interface DecisionPredicateQuestion {
  type: "predicate";
  instructions: string;
  criteria?: { true?: string; false?: string };
}

/** Pick one option from a fixed set with calibrated probabilities. */
export interface DecisionChoiceQuestion<L extends string = string> {
  type: "choice";
  instructions: string;
  /** Maps each option label to its rubric description (`null` when the label suffices). */
  choices: Record<L, string | null>;
}

/** Place the state on an ordered scale of at least two levels, lowest first. */
export interface DecisionScoreQuestion {
  type: "score";
  instructions: string;
  levels: readonly [string, string, ...string[]];
}

/** Locate a target inside one of the request's images (0..1 normalized edges). */
export interface DecisionBoxQuestion {
  type: "box";
  instructions: string;
  /** 0-based index into `images`. */
  image: number;
}

export type DecisionQuestion =
  | DecisionPredicateQuestion
  | DecisionChoiceQuestion
  | DecisionScoreQuestion
  | DecisionBoxQuestion;

export type DecisionQuestions = Record<string, DecisionQuestion>;

export interface DecisionPredicateAnswer {
  type: "predicate";
  /** Calibrated probability of true (0..1). */
  probability: number;
}

export interface DecisionChoiceAnswer<L extends string = string> {
  type: "choice";
  /** Highest-probability option. */
  choice: L;
  /** Probability distribution across every option (sums to 1). */
  probabilities: Record<L, number>;
  /** Concentration of the distribution (0..1). */
  confidence: number;
}

export interface DecisionScoreAnswer {
  type: "score";
  /** Probability-weighted level index (0-based, may be fractional). */
  score: number;
  /** Probability per level index (as string key). */
  probabilities: Record<string, number>;
  /** Concentration of the distribution (0..1). */
  confidence: number;
}

export interface DecisionBoxEdges {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface DecisionBoxAnswer {
  type: "box";
  box: DecisionBoxEdges;
  confidence: number;
}

export interface DecisionRefusedAnswer {
  type: "refused";
  reason?: string;
}

export type DecisionAnswer =
  | DecisionPredicateAnswer
  | DecisionChoiceAnswer
  | DecisionScoreAnswer
  | DecisionBoxAnswer
  | DecisionRefusedAnswer;

export type DecisionAnswerFor<Q extends DecisionQuestion> =
  | (Q extends DecisionChoiceQuestion<infer L>
      ? DecisionChoiceAnswer<L>
      : Q extends DecisionPredicateQuestion
        ? DecisionPredicateAnswer
        : Q extends DecisionBoxQuestion
          ? DecisionBoxAnswer
          : DecisionScoreAnswer)
  | DecisionRefusedAnswer;
