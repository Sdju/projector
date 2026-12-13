import {
  normalizeReviewDiffOutput,
  type ReviewDiffComment,
  type ReviewDiffOutput,
  type ReviewDiffScope,
} from "@ai-projector/core/modules/workspace/index.ts";
import { HttpError } from "../http/index.ts";

export interface ReviewFileMeta {
  path: string;
  staged: boolean;
  working: boolean;
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Extracts a JSON object or array from an agent's markdown/plain-text response. */
export function extractReviewJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;

  const fencedMatches = [...trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/gi)];
  for (let index = fencedMatches.length - 1; index >= 0; index -= 1) {
    const candidate = fencedMatches[index]?.[1]?.trim();
    if (!candidate) continue;
    const parsed = tryParseJson(candidate);
    if (parsed !== undefined) return parsed;
  }

  const direct = tryParseJson(trimmed);
  if (direct !== undefined) return direct;

  const firstObj = trimmed.indexOf("{");
  const lastObj = trimmed.lastIndexOf("}");
  if (firstObj >= 0 && lastObj > firstObj) {
    const parsed = tryParseJson(trimmed.slice(firstObj, lastObj + 1));
    if (parsed !== undefined) return parsed;
  }

  const firstArr = trimmed.indexOf("[");
  const lastArr = trimmed.lastIndexOf("]");
  if (firstArr >= 0 && lastArr > firstArr) {
    const parsed = tryParseJson(trimmed.slice(firstArr, lastArr + 1));
    if (parsed !== undefined) return parsed;
  }

  return undefined;
}

function sliceSnippet(content: string, from: number, to: number): string | undefined {
  const allLines = content.replace(/\r\n?/g, "\n").split("\n");
  if (from < 1 || from > allLines.length) return undefined;
  const end = Math.min(allLines.length, Math.max(from, to), from + 3);
  const excerpt = allLines.slice(from - 1, end);
  if (!excerpt.some((line) => line.trim())) return undefined;
  const joined = excerpt.join("\n");
  return joined.length > 400 ? `${joined.slice(0, 399)}…` : joined;
}

export async function parseAgentReviewResult(
  rawText: string,
  options: {
    scope: ReviewDiffScope;
    files: ReviewFileMeta[];
    jobId?: string;
    readFile?: (path: string) => Promise<string | undefined>;
  },
): Promise<ReviewDiffOutput> {
  const trimmed = rawText.trim();
  const parsed = extractReviewJson(trimmed);
  if (parsed === undefined) {
    if (!trimmed) {
      throw new HttpError(502, "Агент не вернул результат ревью");
    }
    return {
      summary: trimmed,
      comments: [],
      ...(options.jobId ? { jobId: options.jobId } : {}),
    };
  }

  const normalized = normalizeReviewDiffOutput(parsed);
  const fileMap = new Map(options.files.map((item) => [item.path, item]));
  const fileCache = new Map<string, string | null>();
  const seen = new Set<string>();
  const comments: ReviewDiffComment[] = [];

  for (const item of normalized.comments) {
    const meta = fileMap.get(item.path);
    const staged =
      typeof item.staged === "boolean"
        ? item.staged
        : options.scope === "staged"
          ? true
          : options.scope === "working"
            ? false
            : meta
              ? meta.staged && !meta.working
              : false;

    const dedupeKey = `${item.path}:${item.from}:${item.to}:${staged ? 1 : 0}:${item.text}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    let snippet = item.snippet;
    if (!snippet && options.readFile) {
      if (!fileCache.has(item.path)) {
        const loaded = await options.readFile(item.path).catch(() => undefined);
        fileCache.set(item.path, loaded ?? null);
      }
      const content = fileCache.get(item.path);
      if (content) {
        snippet = sliceSnippet(content, item.from, item.to);
      }
    }

    comments.push({
      path: item.path,
      from: item.from,
      to: item.to,
      staged,
      ...(snippet ? { snippet } : {}),
      text: item.text,
    });
  }

  const summary =
    normalized.summary ||
    (comments.length ? `Найдено замечаний: ${comments.length}.` : "Замечаний не найдено.");

  return {
    summary,
    comments,
    ...(options.jobId ? { jobId: options.jobId } : {}),
  };
}

export const REVIEW_DIFF_WORKFLOW_TEMPLATE = `import { defineWorkflow, z } from "@ai-projector/workflow-api";

/**
 * Кастомный workflow агентского ревью изменений.
 * Назначьте его в слот "review.diff", чтобы IDE использовала этот скрипт.
 */
export default defineWorkflow({
  id: "custom/review",
  title: "Ревью изменений агентом (кастомный)",
  description: "Собирает diff Git, запускает агента для анализа и возвращает структурированные замечания.",
  slot: "review.diff",
  input: z
    .object({
      scope: z.enum(["auto", "staged", "working", "all"]).default("auto"),
      backend: z.string().default("").meta({ title: "Агент", "x-projector-options": "agent" }),
      role: z.string().default("").meta({ title: "Роль агента", "x-projector-options": "chat-role" }),
      router: z.string().default("").meta({ title: "Маршрутизатор", "x-projector-options": "router", description: "Явно выбранный агент имеет приоритет над маршрутизатором." }),
      focus: z.string().default("").meta({ title: "Фокус ревью", "x-projector-control": "textarea" }),
    })
    .default({ scope: "auto", focus: "", backend: "", role: "", router: "" }),

  async run(ctx, input) {
    const collected = await ctx.step("collect-git", async () => {
      const status = await ctx.git.status();
      if (!status.length) throw new Error("Нет изменений для ревью");
      const hasStaged = status.some((entry) => entry.index !== " " && entry.index !== "?");
      const staged = input.scope === "staged" || (input.scope === "auto" && hasStaged);
      const diff = await ctx.git.diff({ staged, maxChars: 40_000 });
      const files = status.map((entry) => entry.path);
      return { files, diff };
    });

    const review = await ctx.agent({
      id: "agent-review",
      backend: input.backend || (!input.role && !input.router ? "projector" : undefined),
      role: input.role || undefined,
      router: input.router || undefined,
      isolate: false,
      onQuestion: "skip",
      task: [
        "Проведи код-ревью изменений (только чтение, не изменяй файлы).",
        input.focus ? \`Фокус: \${input.focus}\` : "",
        \`Файлы: \${collected.files.join(", ")}\`,
        collected.diff ? \`Diff:\\n\${collected.diff}\` : "",
        'Верни JSON в блоке \`\`\`json: { "summary": "...", "comments": [{ "path": "...", "from": 1, "to": 1, "staged": false, "text": "..." }] }',
      ]
        .filter(Boolean)
        .join("\\n\\n"),
    });

    return ctx.step("parse-review", () => {
      const match = review.result.match(/\\\`\\\`\\\`(?:json)?\\s*\\n([\\s\\S]*?)\\n\\\`\\\`\\\`/i);
      const parsed = JSON.parse((match?.[1] ?? review.result).trim());
      return {
        summary: String(parsed.summary ?? ""),
        comments: Array.isArray(parsed.comments) ? parsed.comments : [],
        jobId: review.jobId,
      };
    });
  },
});
`;
