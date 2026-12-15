import { HttpError } from "../http/index.ts";
import type {
  IssueComment,
  PullRequestApprovalResult,
  PullRequestApprovals,
  PullRequestCommentPosition,
  PullRequestDiscussion,
  PullRequestDiscussionNote,
  PullRequestReview,
} from "@ai-projector/core/modules/workspace/index.ts";
import { gitlabWriter, type GitlabReader } from "./api.ts";
import { nextPage, projectId } from "./browser.ts";
import {
  gitlabComment,
  gitlabNotes,
  gitlabUser,
  NOTE_PAGE,
  NOTE_PAGES,
  optional,
  type GitlabNote,
  type GitlabUser,
} from "./trackers.ts";

export interface ApiApprovals {
  approved_by?: Array<{ user?: GitlabUser }>;
  approvals_required?: number;
  approvals_left?: number;
  user_has_approved?: boolean;
  user_can_approve?: boolean;
}

interface ApiDiscussionPosition {
  new_path?: string | null;
  old_path?: string | null;
  new_line?: number | null;
  old_line?: number | null;
}

interface ApiDiscussionNote extends GitlabNote {
  resolvable?: boolean;
  resolved?: boolean;
  resolved_by?: GitlabUser | null;
  resolved_at?: string | null;
  position?: ApiDiscussionPosition | null;
}

interface ApiDiscussion {
  id: string;
  individual_note?: boolean;
  notes?: ApiDiscussionNote[];
}

const DISCUSSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function mergeRequestNumber(number: number) {
  if (!Number.isInteger(number) || number <= 0)
    throw new HttpError(400, "Укажите номер merge request");
  return number;
}

function safeDiscussionId(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!DISCUSSION_ID.test(id)) throw new HttpError(400, "Укажите идентификатор обсуждения");
  return id;
}

function safeCommentBody(value: unknown): string {
  const body = typeof value === "string" ? value.trim() : "";
  if (!body) throw new HttpError(400, "Введите текст комментария");
  return body;
}

export function approvalsOf(raw: ApiApprovals, login = ""): PullRequestApprovals {
  const approvedBy = (raw.approved_by ?? []).flatMap((entry) =>
    entry.user ? [gitlabUser(entry.user)] : [],
  );
  const required = Number(raw.approvals_required);
  const left = Number(raw.approvals_left);
  const userHasApproved =
    typeof raw.user_has_approved === "boolean"
      ? raw.user_has_approved
      : login
        ? approvedBy.some((user) => user.login === login)
        : undefined;
  return {
    approvedBy,
    required: Number.isFinite(required) && required > 0 ? required : 0,
    left: Number.isFinite(left) && left >= 0 ? left : 0,
    ...(userHasApproved !== undefined ? { userHasApproved } : {}),
    ...(typeof raw.user_can_approve === "boolean" ? { userCanApprove: raw.user_can_approve } : {}),
  };
}

export function approvedBy(raw: ApiApprovals): PullRequestReview[] {
  return (raw.approved_by ?? []).flatMap((entry) =>
    entry.user
      ? [
          {
            id: entry.user.id ?? 0,
            author: gitlabUser(entry.user),
            // Approvals are the only review state this endpoint exposes; resubmissions are not.
            state: "approved" as const,
            body: "",
            htmlUrl: "",
            submittedAt: "",
          },
        ]
      : [],
  );
}

function mapPosition(raw?: ApiDiscussionPosition | null): PullRequestCommentPosition | undefined {
  if (!raw) return undefined;
  const path = raw.new_path || raw.old_path || "";
  if (!path) return undefined;
  return {
    path,
    ...(raw.old_path && raw.old_path !== raw.new_path ? { oldPath: raw.old_path } : {}),
    ...(typeof raw.new_line === "number" ? { line: raw.new_line } : {}),
    ...(typeof raw.old_line === "number" ? { oldLine: raw.old_line } : {}),
  };
}

function mapDiscussionNote(raw: ApiDiscussionNote): PullRequestDiscussionNote {
  const position = mapPosition(raw.position);
  return {
    ...gitlabComment(raw),
    ...(typeof raw.resolvable === "boolean" ? { resolvable: raw.resolvable } : {}),
    ...(typeof raw.resolved === "boolean" ? { resolved: raw.resolved } : {}),
    ...(raw.resolved_by?.username ? { resolvedBy: gitlabUser(raw.resolved_by) } : {}),
    ...(raw.resolved_at ? { resolvedAt: raw.resolved_at } : {}),
    ...(position ? { position } : {}),
  };
}

function mapDiscussion(raw: ApiDiscussion): PullRequestDiscussion | null {
  const rows = Array.isArray(raw.notes) ? raw.notes.filter((note) => note.system !== true) : [];
  if (!rows.length) return null;
  const notes = rows.map(mapDiscussionNote);
  const resolvableNotes = notes.filter((note) => note.resolvable === true);
  const resolvable = resolvableNotes.length > 0;
  const resolved = resolvable && resolvableNotes.every((note) => note.resolved === true);
  const resolvedBy = resolved
    ? resolvableNotes.find((note) => note.resolvedBy)?.resolvedBy
    : undefined;
  return {
    id: String(raw.id),
    individualNote: raw.individual_note === true,
    resolvable,
    resolved,
    ...(resolvedBy ? { resolvedBy } : {}),
    notes,
  };
}

/** Threaded MR discussions; falls back to `/notes` when `/discussions` is unavailable (404). */
export async function mergeRequestDiscussions(
  reader: GitlabReader,
  id: string,
  iid: number,
): Promise<{
  comments: IssueComment[];
  discussions: PullRequestDiscussion[];
  truncated: boolean;
}> {
  const discussions: PullRequestDiscussion[] = [];
  const comments: IssueComment[] = [];
  for (let page = 1; page <= NOTE_PAGES; page++) {
    const query = new URLSearchParams({
      per_page: String(NOTE_PAGE),
      page: String(page),
    });
    let response;
    try {
      response = await reader.request<ApiDiscussion[]>(
        `/projects/${id}/merge_requests/${iid}/discussions?${query}`,
      );
    } catch (error) {
      if (page === 1 && error instanceof HttpError && error.status === 404) {
        const fallback = await gitlabNotes(reader, `/projects/${id}/merge_requests/${iid}/notes`);
        return {
          comments: fallback.comments,
          discussions: fallback.comments.map((note) => ({
            id: String(note.id),
            individualNote: true,
            resolvable: false,
            resolved: false,
            notes: [note],
          })),
          truncated: fallback.truncated,
        };
      }
      throw error;
    }
    const rows = Array.isArray(response.data) ? response.data : [];
    for (const row of rows) {
      const mapped = mapDiscussion(row);
      if (!mapped) continue;
      discussions.push(mapped);
      for (const note of row.notes ?? []) {
        if (note.system !== true) comments.push(gitlabComment(note));
      }
    }
    const next = nextPage(response.headers, page, rows.length, NOTE_PAGE);
    if (!next) return { comments, discussions, truncated: false };
    if (page === NOTE_PAGES) return { comments, discussions, truncated: true };
  }
  return { comments, discussions, truncated: false };
}

/** Creates a standalone comment (`notes`) or a resolvable thread (`discussions`) on an MR. */
export async function createGitlabMergeRequestComment(
  repository: string,
  number: number,
  body: string,
  thread = false,
): Promise<PullRequestDiscussion> {
  const iid = mergeRequestNumber(number);
  const text = safeCommentBody(body);
  const writer = await gitlabWriter(repository);
  const id = projectId(writer.target.path);
  if (thread) {
    const raw = await writer.send<ApiDiscussion>(
      "POST",
      `/projects/${id}/merge_requests/${iid}/discussions`,
      { body: text },
    );
    const mapped = mapDiscussion(raw);
    if (!mapped) throw new HttpError(502, "GitLab вернул пустое обсуждение");
    return mapped;
  }
  const raw = await writer.send<ApiDiscussionNote>(
    "POST",
    `/projects/${id}/merge_requests/${iid}/notes`,
    { body: text },
  );
  const note = mapDiscussionNote(raw);
  // `/notes` returns a note id rather than a hex discussion id, so it cannot be resolved via `/discussions/:id`.
  return {
    id: String(note.id),
    individualNote: true,
    resolvable: false,
    resolved: false,
    notes: [note],
  };
}

/** Replies inside an existing MR discussion thread. */
export async function replyGitlabMergeRequestDiscussion(
  repository: string,
  number: number,
  discussionId: string,
  body: string,
): Promise<PullRequestDiscussionNote> {
  const iid = mergeRequestNumber(number);
  const discId = safeDiscussionId(discussionId);
  const text = safeCommentBody(body);
  const writer = await gitlabWriter(repository);
  const id = projectId(writer.target.path);
  const raw = await writer.send<ApiDiscussionNote>(
    "POST",
    `/projects/${id}/merge_requests/${iid}/discussions/${encodeURIComponent(discId)}/notes`,
    { body: text },
  );
  return mapDiscussionNote(raw);
}

/** Resolves or unresolves a GitLab MR discussion thread. */
export async function resolveGitlabMergeRequestDiscussion(
  repository: string,
  number: number,
  discussionId: string,
  resolved: boolean,
): Promise<PullRequestDiscussion> {
  const iid = mergeRequestNumber(number);
  const discId = safeDiscussionId(discussionId);
  if (typeof resolved !== "boolean") throw new HttpError(400, "Укажите состояние resolved");
  const writer = await gitlabWriter(repository);
  const id = projectId(writer.target.path);
  const raw = await writer.send<ApiDiscussion>(
    "PUT",
    `/projects/${id}/merge_requests/${iid}/discussions/${encodeURIComponent(discId)}`,
    { resolved },
  );
  const mapped = mapDiscussion(raw);
  if (!mapped) throw new HttpError(502, "GitLab вернул пустое обсуждение");
  return mapped;
}

/** Approves a GitLab merge request and returns the updated approval state. */
export async function approveGitlabMergeRequest(
  repository: string,
  number: number,
  sha = "",
): Promise<PullRequestApprovalResult> {
  const iid = mergeRequestNumber(number);
  const writer = await gitlabWriter(repository);
  const id = projectId(writer.target.path);
  const payload = typeof sha === "string" && sha.trim() ? { sha: sha.trim() } : {};
  const raw = await writer.send<ApiApprovals>(
    "POST",
    `/projects/${id}/merge_requests/${iid}/approve`,
    payload,
  );
  const data = raw && typeof raw === "object" ? raw : {};
  const approvals = approvalsOf(data, writer.login);
  return {
    approvals: {
      ...approvals,
      userHasApproved: approvals.userHasApproved ?? true,
    },
    reviews: approvedBy(data),
  };
}

/** Revokes the current user's approval on a GitLab merge request. */
export async function unapproveGitlabMergeRequest(
  repository: string,
  number: number,
): Promise<PullRequestApprovalResult> {
  const iid = mergeRequestNumber(number);
  const writer = await gitlabWriter(repository);
  const id = projectId(writer.target.path);
  const raw = await writer.send<ApiApprovals | undefined>(
    "POST",
    `/projects/${id}/merge_requests/${iid}/unapprove`,
  );
  const data =
    raw && typeof raw === "object" && "approved_by" in raw
      ? raw
      : await optional(
          writer.get<ApiApprovals>(`/projects/${id}/merge_requests/${iid}/approvals`),
          {},
        );
  const approvals = approvalsOf(data, writer.login);
  return {
    approvals: {
      ...approvals,
      userHasApproved: approvals.userHasApproved ?? false,
    },
    reviews: approvedBy(data),
  };
}
