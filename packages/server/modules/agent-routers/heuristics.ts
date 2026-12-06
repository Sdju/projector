import type {
  AgentRouterCandidate,
  AgentRouterCondition,
  AgentRouterPreference,
  AgentRouterRule,
  AgentTaskComplexity,
  AgentTaskSignals,
} from "@ai-projector/core/modules/agent-router/index.ts";
import type { AgentHistoryTurn } from "../providers/index.ts";
import type { MessagePart } from "../agent/index.ts";

export interface RouteTaskContext {
  message: string;
  parts?: readonly MessagePart[];
  history?: readonly AgentHistoryTurn[];
  roleId?: string;
  projectId?: string;
  /** Optional restriction to specific backend ids (e.g. `["projector"]` for read-only tasks). */
  allowedBackends?: readonly string[];
}

const HIGH_COMPLEXITY_HINTS = [
  "архитектур",
  "ревью",
  "review",
  "рефактор",
  "refactor",
  "отлад",
  "debug",
  "безопасност",
  "security",
  "уязвимост",
  "производительност",
  "performance",
  "оптимиз",
  "миграц",
  "migration",
  "спроектир",
  "design",
  "исследуй",
  "investigate",
  "root cause",
  "diff",
  "race condition",
];

const LOW_COMPLEXITY_HINTS = [
  "переведи",
  "translate",
  "кратко",
  "коротко",
  "одним словом",
  "форматируй",
  "format",
  "переименуй",
  "rename",
  "опечатк",
  "typo",
  "commit message",
  "сообщение коммита",
];

function historyChars(history?: readonly AgentHistoryTurn[]): number {
  if (!history?.length) return 0;
  let total = 0;
  for (const turn of history) {
    total += turn.content?.length ?? 0;
    if (turn.tools?.length) {
      for (const tool of turn.tools) {
        total += (tool.input?.length ?? 0) + (tool.output?.length ?? 0);
      }
    }
  }
  return total;
}

/**
 * Fast, deterministic task feature extraction (no LLM call).
 * Estimates context size, attachments, and complexity tier from the prompt and history.
 */
export function analyzeTaskSignals(
  context: RouteTaskContext,
  rules: readonly AgentRouterRule[] = [],
): AgentTaskSignals {
  const message = context.message ?? "";
  const lower = message.toLowerCase();
  const parts = context.parts ?? [];
  const hasImages = parts.some((part) => part.type === "image");
  const fileCount = parts.filter((part) => part.type === "file").length;
  const hasFiles = fileCount > 0;
  const chars = message.length + historyChars(context.history);
  // Rough 3.8 chars/token heuristic + overhead for images/files.
  const estimatedTokens = Math.ceil(chars / 3.8) + (hasImages ? 1_200 : 0) + fileCount * 400;

  let points = 0;
  const complexityReasons: string[] = [];

  if (message.length >= 1_200 || estimatedTokens >= 8_000) {
    points += 2;
    complexityReasons.push("большой контекст");
  } else if (message.length >= 350 || estimatedTokens >= 2_000) {
    points += 1;
    complexityReasons.push("средний объём");
  }

  if (fileCount >= 3) {
    points += 2;
    complexityReasons.push(`${fileCount} файлов`);
  } else if (fileCount >= 1) {
    points += 1;
    complexityReasons.push("прикреплены файлы");
  }

  if (message.includes("```") || /@@ -\d+,\d+ \+\d+,\d+ @@/.test(message)) {
    points += 1;
    complexityReasons.push("код/diff в запросе");
  }

  const highHits = HIGH_COMPLEXITY_HINTS.filter((hint) => lower.includes(hint));
  if (highHits.length >= 2) {
    points += 3;
    complexityReasons.push(`глубокая задача (${highHits.slice(0, 2).join(", ")})`);
  } else if (highHits.length === 1) {
    points += 1;
    complexityReasons.push(`сигнал «${highHits[0]}»`);
  }

  if (LOW_COMPLEXITY_HINTS.some((hint) => lower.includes(hint)) && message.length < 300) {
    points -= 2;
    complexityReasons.push("простая операция");
  }

  let complexity: AgentTaskComplexity;
  if (points >= 3) complexity = "high";
  else if (points >= 1) complexity = "medium";
  else complexity = "low";

  const base: AgentTaskSignals = {
    chars,
    estimatedTokens,
    hasImages,
    hasFiles,
    fileCount,
    complexity,
    complexityReasons,
    matchedRules: [],
  };

  const matchedRules = rules
    .filter((rule) => matchesCondition(rule.when, base, lower, context.roleId))
    .map((rule) => rule.id);

  return { ...base, matchedRules };
}

export function matchesCondition(
  condition: AgentRouterCondition,
  signals: AgentTaskSignals,
  lowerMessage: string,
  roleId?: string,
): boolean {
  if (condition.hasImages !== undefined && condition.hasImages !== signals.hasImages) return false;
  if (condition.hasFiles !== undefined && condition.hasFiles !== signals.hasFiles) return false;
  if (condition.minChars !== undefined && signals.chars < condition.minChars) return false;
  if (condition.maxChars !== undefined && signals.chars > condition.maxChars) return false;
  if (
    condition.minContextTokens !== undefined &&
    signals.estimatedTokens < condition.minContextTokens
  ) {
    return false;
  }
  if (condition.roles?.length && (!roleId || !condition.roles.includes(roleId))) return false;
  if (condition.complexity?.length && !condition.complexity.includes(signals.complexity)) {
    return false;
  }
  if (condition.patterns?.length) {
    const hit = condition.patterns.some((pattern) => lowerMessage.includes(pattern.toLowerCase()));
    if (!hit) return false;
  }
  return true;
}

export function matchesPreference(
  candidate: AgentRouterCandidate,
  prefer: AgentRouterPreference,
): boolean {
  if (prefer.candidates?.includes(candidate.id)) return true;
  if (prefer.backends?.includes(candidate.backend)) return true;
  if (candidate.tier && prefer.tiers?.includes(candidate.tier)) return true;
  if (candidate.tags?.some((tag) => prefer.tags?.includes(tag))) return true;
  return false;
}
