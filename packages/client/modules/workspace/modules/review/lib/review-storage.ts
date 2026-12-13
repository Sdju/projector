export type ReviewCommentStatus = "open" | "fixed" | "accepted";

/** A remark on a line or a range of a file in the current review. */
export interface ReviewComment {
  id: string;
  path: string;
  /** First line, counted from 1. */
  from: number;
  /** Last line, counted from 1 and included. */
  to: number;
  /** The Git diff the remark belongs to; absent for a working file. */
  staged?: boolean;
  /** Short excerpt of the remarked lines captured when the remark was opened. */
  snippet?: string;
  text: string;
  /** Resolution status of the remark; absent means `"open"`. */
  status?: ReviewCommentStatus;
  createdAt: number;
}

export interface ReviewRange {
  path: string;
  from: number;
  to: number;
  staged?: boolean;
  snippet?: string;
}

const storageKey = (projectId: string) => `projector:review:v1:${projectId}`;
const REVIEW_STATUSES = new Set<ReviewCommentStatus>(["open", "fixed", "accepted"]);

export function commentId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function isReviewCommentStatus(value: unknown): value is ReviewCommentStatus {
  return typeof value === "string" && REVIEW_STATUSES.has(value as ReviewCommentStatus);
}

function normalizeSnippet(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const lines = value.replace(/\r\n?/g, "\n").split("\n").slice(0, 4);
  if (!lines.some((line) => line.trim())) return undefined;
  const joined = lines.join("\n");
  return joined.length > 400 ? `${joined.slice(0, 399)}…` : joined;
}

function asRange(value: unknown): ReviewRange | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.path !== "string" || !item.path) return undefined;
  if (typeof item.from !== "number" || !Number.isInteger(item.from) || item.from < 1) {
    return undefined;
  }
  const to = typeof item.to === "number" ? item.to : item.from;
  if (!Number.isInteger(to) || to < item.from) return undefined;
  const snippet = normalizeSnippet(item.snippet);
  return {
    path: item.path,
    from: item.from,
    to,
    ...(typeof item.staged === "boolean" ? { staged: item.staged } : {}),
    ...(snippet !== undefined ? { snippet } : {}),
  };
}

function asComment(value: unknown): ReviewComment | undefined {
  const range = asRange(value);
  if (!range || !value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id) return undefined;
  if (typeof item.text !== "string" || !item.text.trim()) return undefined;
  const createdAt = typeof item.createdAt === "number" ? item.createdAt : Date.now();
  const status = isReviewCommentStatus(item.status) ? item.status : undefined;
  return {
    ...range,
    id: item.id,
    text: item.text.trim(),
    ...(status && status !== "open" ? { status } : {}),
    createdAt,
  };
}

function asViewed(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key && typeof entry === "string") result[key] = entry;
  }
  return result;
}

export function loadReviewStorage(projectId: string): {
  comments: ReviewComment[];
  viewed: Record<string, string>;
} {
  try {
    const raw = sessionStorage.getItem(storageKey(projectId));
    if (!raw) return { comments: [], viewed: {} };
    const parsed = JSON.parse(raw) as { comments?: unknown; viewed?: unknown };
    const comments = Array.isArray(parsed.comments)
      ? parsed.comments.map(asComment).filter((item): item is ReviewComment => !!item)
      : [];
    return { comments, viewed: asViewed(parsed.viewed) };
  } catch {
    return { comments: [], viewed: {} };
  }
}

export function persistReviewStorage(
  projectId: string,
  comments: ReviewComment[],
  viewed: Record<string, string>,
) {
  try {
    sessionStorage.setItem(storageKey(projectId), JSON.stringify({ comments, viewed }));
  } catch {
    // Private mode or a full store: the review still works until reload.
  }
}

export function normalizeReviewRange(range: ReviewRange): ReviewRange {
  if (!range.path.trim()) throw new Error("Укажите путь файла");
  if (!Number.isInteger(range.from) || range.from < 1) {
    throw new Error("from: нужно целое число от 1");
  }
  const to = range.to;
  if (!Number.isInteger(to) || to < range.from) {
    throw new Error("to: конец диапазона раньше начала");
  }
  const snippet = normalizeSnippet(range.snippet);
  return {
    path: range.path,
    from: range.from,
    to,
    ...(typeof range.staged === "boolean" ? { staged: range.staged } : {}),
    ...(snippet !== undefined ? { snippet } : {}),
  };
}
