export type ReviewDiffScope = "auto" | "staged" | "working" | "all";

export interface ReviewDiffComment {
  path: string;
  from: number;
  to: number;
  staged?: boolean;
  snippet?: string;
  text: string;
}

export interface ReviewDiffOutput {
  summary: string;
  comments: ReviewDiffComment[];
  jobId?: string;
}

export interface ReviewDiffStartInput {
  scope?: ReviewDiffScope;
  focus?: string;
  backend?: string;
  role?: string;
  router?: string;
  wait?: boolean;
}

function normalizePath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function normalizeLine(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 1) return parsed;
  }
  return undefined;
}

function normalizeSnippet(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").slice(0, 4);
  if (!lines.some((line) => line.trim())) return undefined;
  const joined = lines.join("\n");
  return joined.length > 400 ? `${joined.slice(0, 399)}…` : joined;
}

function normalizeComment(raw: unknown): ReviewDiffComment | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const path = normalizePath(item.path ?? item.file);
  if (!path) return undefined;
  const from = normalizeLine(item.from ?? item.line ?? item.startLine) ?? 1;
  const rawTo = normalizeLine(item.to ?? item.endLine);
  const to = rawTo && rawTo >= from ? rawTo : from;
  const textRaw = item.text ?? item.comment ?? item.message ?? item.body;
  const text = typeof textRaw === "string" ? textRaw.trim() : "";
  if (!text) return undefined;
  const snippet = normalizeSnippet(item.snippet);
  return {
    path,
    from,
    to,
    ...(typeof item.staged === "boolean" ? { staged: item.staged } : {}),
    ...(snippet !== undefined ? { snippet } : {}),
    text,
  };
}

/** Normalizes output of any `review.diff` slot workflow into `{ summary, comments, jobId? }`. */
export function normalizeReviewDiffOutput(output: unknown): ReviewDiffOutput {
  if (Array.isArray(output)) {
    const comments = output
      .map(normalizeComment)
      .filter((item): item is ReviewDiffComment => item !== undefined);
    return { summary: "", comments };
  }
  if (typeof output === "string") {
    return { summary: output.trim(), comments: [] };
  }
  if (!output || typeof output !== "object") {
    return { summary: "", comments: [] };
  }
  const obj = output as Record<string, unknown>;
  const rawComments = Array.isArray(obj.comments)
    ? obj.comments
    : Array.isArray(obj.remarks)
      ? obj.remarks
      : Array.isArray(obj.issues)
        ? obj.issues
        : [];
  const comments = rawComments
    .map(normalizeComment)
    .filter((item): item is ReviewDiffComment => item !== undefined);
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
  const jobId = typeof obj.jobId === "string" && obj.jobId.trim() ? obj.jobId.trim() : undefined;
  return {
    summary,
    comments,
    ...(jobId ? { jobId } : {}),
  };
}
