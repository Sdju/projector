import type { ReviewComment, ReviewCommentStatus } from "./review-session.ts";

export const REVIEW_STATUS_LABELS: Record<ReviewCommentStatus, string> = {
  open: "Открыто",
  fixed: "Исправлено",
  accepted: "Принято",
};

export const REVIEW_STATUS_ORDER: readonly ReviewCommentStatus[] = ["open", "fixed", "accepted"];

export function reviewStatusOf(comment: ReviewComment): ReviewCommentStatus {
  return comment.status ?? "open";
}

export interface ReviewCommentGroup {
  key: string;
  path: string;
  name: string;
  directory: string;
  staged: boolean;
  rows: ReviewComment[];
}

/** Группирует видимые замечания по файлу и стороне diff (staged/working). */
export function groupReviewComments(comments: readonly ReviewComment[]): ReviewCommentGroup[] {
  const byKey = new Map<string, { path: string; staged: boolean; rows: ReviewComment[] }>();
  for (const comment of comments) {
    const staged = comment.staged === true;
    const key = `${comment.path}:${staged ? "staged" : "working"}`;
    let group = byKey.get(key);
    if (!group) {
      group = { path: comment.path, staged, rows: [] };
      byKey.set(key, group);
    }
    group.rows.push(comment);
  }
  return [...byKey.entries()].map(([key, group]) => {
    const parts = group.path.split("/");
    const name = parts.at(-1)!;
    const directory = parts.slice(0, -1).join("/");
    const rows = [...group.rows].sort((a, b) => a.from - b.from || a.createdAt - b.createdAt);
    return {
      key,
      path: group.path,
      name,
      directory,
      staged: group.staged,
      rows,
    };
  });
}

export function reviewSnippetLines(comment: ReviewComment): { number: number; text: string }[] {
  if (!comment.snippet) return [];
  return comment.snippet.split("\n").map((line, index) => ({
    number: comment.from + index,
    text: line,
  }));
}
