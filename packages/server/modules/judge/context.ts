import type { JudgeAnswer, JudgeApprovalRequest } from "./approval.ts";
import { actionText } from "./verdict.ts";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

interface Question {
  id: string;
  question: string;
  options: { id: string; label: string }[];
}

const MESSAGE_LIMIT = 550;
const QUESTION_LIMIT = 220;
const RECENT_EXCHANGES = 4;
const RECENT_ACTIONS = 4;
const PENDING_TOOLS = 32;

const clip = (text: string, limit: number) => {
  const value = text.trim();
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
};

function append<T>(items: T[], item: T, max: number): void {
  items.push(item);
  if (items.length > max) items.shift();
}

function toolTarget(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const { path, command } = input as { path?: unknown; command?: unknown };
  if (typeof path === "string" && path.trim()) return clip(path, QUESTION_LIMIT);
  if (typeof command !== "string") return undefined;
  const [program, verb] = command.trim().split(/\s+/, 2);
  if (!program || !/^[\w./-]+$/.test(program)) return undefined;
  // A brief operation name is enough here. Arguments and shell output may contain secrets.
  const hasVerb =
    /^(git|npm|pnpm|vp|cargo|docker)$/.test(program) && verb && /^[a-z][a-z-]*$/.test(verb);
  return clip(hasVerb ? `${program} ${verb}` : program, QUESTION_LIMIT);
}

/** Keeps a small snapshot local to one run. Only the snapshot is sent to the judge. */
export function createJudgeContext(chat: { message?: string; history: ChatTurn[] }) {
  const exchanges: { question?: string; user: string }[] = [];
  const permissions: { tool: string; action?: string; decision: string }[] = [];
  const results: { tool: string; target?: string; status: string; exitCode?: number }[] = [];
  const targets = new Map<string, string>();
  let intentRevision = 0;

  function user(text: string, question?: string): void {
    const message = clip(text, MESSAGE_LIMIT);
    if (!message) return;
    append(
      exchanges,
      { ...(question ? { question: clip(question, QUESTION_LIMIT) } : {}), user: message },
      RECENT_EXCHANGES,
    );
    intentRevision++;
  }

  const recent: number[] = [];
  for (
    let index = chat.history.length - 1;
    index >= 0 && recent.length < RECENT_EXCHANGES;
    index--
  ) {
    if (chat.history[index]?.role === "user" && chat.history[index]?.content.trim())
      recent.push(index);
  }
  for (const index of recent.reverse()) {
    const previous = chat.history[index - 1];
    user(
      chat.history[index]!.content,
      previous?.role === "assistant" ? previous.content.trim().slice(-QUESTION_LIMIT) : undefined,
    );
  }
  if (chat.message) {
    const previous = chat.history.at(-1);
    user(
      chat.message,
      previous?.role === "assistant" ? previous.content.trim().slice(-QUESTION_LIMIT) : undefined,
    );
  }

  return {
    user,
    answer(this: void, questions: Question[], answers: Record<string, string[]> | null): void {
      if (!answers) return;
      for (const question of questions) {
        const selected = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
        if (!selected?.length) continue;
        const labels = selected.slice(0, RECENT_EXCHANGES).map((value) => {
          const option = question.options.find((item) => item.id === value);
          return clip(option?.label ?? value, QUESTION_LIMIT);
        });
        user(labels.join(", "), question.question);
      }
    },
    permission(request: JudgeApprovalRequest, answer: JudgeAnswer): void {
      if (answer === false) intentRevision++;
      const action = clip(actionText(request) || request.title || "", MESSAGE_LIMIT);
      append(
        permissions,
        {
          tool: clip(request.tool, QUESTION_LIMIT),
          ...(action ? { action } : {}),
          decision: answer === "always" ? "always" : answer ? "once" : "denied",
        },
        RECENT_ACTIONS,
      );
    },
    observe(event: string, data: unknown): void {
      if ((event !== "tool" && event !== "tool-result") || !data || typeof data !== "object")
        return;
      const { id, name, input, error, output } = data as Record<string, unknown>;
      const key = typeof id === "string" ? id : "";
      if (event === "tool") {
        const target = toolTarget(input);
        if (!key || !target) return;
        if (targets.size >= PENDING_TOOLS && !targets.has(key)) {
          const oldest = targets.keys().next().value;
          if (oldest !== undefined) targets.delete(oldest);
        }
        targets.set(key, target);
        return;
      }
      if (typeof name !== "string" || !name.trim()) return;
      const target = targets.get(key);
      targets.delete(key);
      const exitCode =
        output &&
        typeof output === "object" &&
        "exitCode" in output &&
        typeof output.exitCode === "number" &&
        Number.isSafeInteger(output.exitCode)
          ? output.exitCode
          : undefined;
      append(
        results,
        {
          tool: clip(name, QUESTION_LIMIT),
          ...(target ? { target } : {}),
          status:
            error !== undefined || (exitCode !== undefined && exitCode !== 0)
              ? "failed"
              : "completed",
          ...(exitCode === undefined ? {} : { exitCode }),
        },
        RECENT_ACTIONS,
      );
    },
    snapshot(): string | undefined {
      if (exchanges.length || permissions.length || results.length)
        return JSON.stringify({ exchanges, permissions, results });
      return undefined;
    },
    intentRevision: () => intentRevision,
  };
}
