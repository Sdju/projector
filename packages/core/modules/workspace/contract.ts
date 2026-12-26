export interface FileEntry {
  name: string;
  path: string;
  directory: boolean;
  executable?: boolean;
  ignored?: boolean;
  disabled?: boolean;
}
export interface FileContent {
  path: string;
  content: string;
  archive?: ArchiveContent;
  readonly?: boolean;
  binary?: boolean;
  size?: number;
  /** The file was not read: it is this many bytes, and the user is asked before it is opened. */
  large?: number;
}
export interface ArchiveEntry {
  path: string;
  type: "file" | "directory" | "symlink" | "hardlink" | "other";
  size: number;
  modified?: string;
  link?: string;
}
export interface ArchiveContent {
  format: string;
  size: number;
  entries: ArchiveEntry[];
  truncated: boolean;
}
export interface SearchMatch {
  /** Character offsets (UTF-16 code units) into the hit text. */
  start: number;
  end: number;
}
export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}
/** Content search accepts a pasted snippet; path search stays shorter. */
export const SEARCH_QUERY_MAX = 2000;
export interface SearchHit {
  path: string;
  line: number;
  column: number;
  text: string;
  matches: SearchMatch[];
}
export interface GitChange {
  path: string;
  originalPath?: string;
  index: string;
  worktree: string;
  executable?: boolean;
  /** Строки staged-стороны (`git diff --cached --numstat`). */
  indexAdditions?: number;
  indexDeletions?: number;
  /** Строки рабочей копии (`git diff --numstat`; для неотслеживаемых — число строк файла). */
  worktreeAdditions?: number;
  worktreeDeletions?: number;
}
export interface RepositoryList {
  repositories: { path: string; folder: string; git: GitOverview | null }[];
  truncated: boolean;
  unreadable: number;
}
export interface GitOverview {
  available: boolean;
  branch: string;
  changes: GitChange[];
}
/** Shared metadata for binary and raster-image diffs across working copy, snapshots and commits. */
export interface BinaryDiffMeta {
  binary?: boolean;
  /** Raster image preview is available for the current/modified side. */
  image?: boolean;
  /** Raster image preview is available for the original/before side. */
  originalImage?: boolean;
  /** Old path when the file was renamed or copied. */
  originalPath?: string;
  /** Byte size of the original version, when binary. */
  originalSize?: number;
  /** Byte size of the modified version, when binary. */
  size?: number;
  /** Git status mark (`A`, `M`, `D`, `R`, `C`, `?`, …) for binary fallback display. */
  status?: string;
}
export interface FileComparison extends BinaryDiffMeta {
  path: string;
  original: string;
  modified: string;
  staged: boolean;
}
/** Two sides of a file compared between snapshots; no working-copy state is involved. */
export interface FileSides extends BinaryDiffMeta {
  path: string;
  original: string;
  modified: string;
  tooLarge?: boolean;
}
/** Index text of a tracked file; the editor diffs against it live, like VS Code. */
export interface GitGutter {
  available: boolean;
  original: string;
}

export interface GitRef {
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
}
export interface GitCommit {
  hash: string;
  parents: string[];
  subject: string;
  author: string;
  email: string;
  /** ISO 8601 author date. */
  date: string;
  refs: GitRef[];
  /** The commit is reachable from HEAD but not from its upstream. */
  unpushed: boolean;
}
/** One page of history; `next` is the `skip` of the following page. */
export interface GitLog {
  available: boolean;
  head: string;
  upstream: string;
  ahead: number;
  behind: number;
  /** `user.email` of the repository, to dim the author of one's own commits. */
  me: string;
  commits: GitCommit[];
  next: number | null;
}
export interface GitCommitFile {
  path: string;
  originalPath?: string;
  /** A, M, D, R, C or T. */
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
}
export interface GitCommitDetail extends Omit<GitCommit, "unpushed"> {
  body: string;
  committer: string;
  committerDate: string;
  additions: number;
  deletions: number;
  /** Changes of this commit against its first parent, limited to the project folder. */
  files: GitCommitFile[];
}
export interface CommitComparison extends BinaryDiffMeta {
  path: string;
  original: string;
  modified: string;
  hash: string;
  /** Short hash of the first parent; empty for a root commit. */
  parent: string;
  /** Full hash of the first parent, when needed to fetch binary assets of the before side. */
  parentHash?: string;
}

export interface GitBranch {
  /** Short name: `main`, or `origin/main` for a remote-tracking branch. */
  name: string;
  kind: "local" | "remote";
  current: boolean;
  /** Short name of the upstream of a local branch; empty when there is none. */
  upstream: string;
  /** The configured upstream no longer exists. */
  gone: boolean;
  ahead: number;
  behind: number;
  /** Local branch fully merged into HEAD, so it can be deleted without force. */
  merged: boolean;
  hash: string;
  subject: string;
  /** ISO 8601 committer date of the tip. */
  date: string;
}
export interface GitBranches {
  available: boolean;
  /** Current branch name, or the short hash while HEAD is detached. */
  current: string;
  detached: boolean;
  /** Configured remote names; empty when the repository has no remote. */
  remotes: string[];
  branches: GitBranch[];
}
export type GitSyncAction = "fetch" | "pull" | "push";
export interface GitSync {
  action: GitSyncAction;
  /** Branch state after the network operation, ready to replace the previous list. */
  branches: GitBranches;
  /** Short human explanation of what happened; safe to show in a notification. */
  message: string;
}
export interface GitCommitResult {
  /** Short hash of the created or amended commit. */
  hash: string;
  /** First line of the commit message recorded by Git. */
  subject: string;
  /** Working tree overview after the commit. */
  overview: GitOverview;
}
export interface GitCommitMessage {
  /** Generated commit message draft ready for user review. */
  message: string;
  /** True when the draft was generated from staged changes only. */
  staged: boolean;
}

/** Reaction names of the GitHub REST API (`laugh` is 😄, `hooray` is 🎉). */
export type ReactionKind =
  | "+1"
  | "-1"
  | "laugh"
  | "hooray"
  | "confused"
  | "heart"
  | "rocket"
  | "eyes";
/** Only reactions somebody left; the host's zero counters are dropped. */
export interface Reaction {
  content: ReactionKind;
  count: number;
}
export interface IssueLabel {
  name: string;
  /** Hex color without the leading `#`. */
  color: string;
}
export interface IssueUser {
  login: string;
  avatarUrl: string;
}
export interface Issue {
  number: number;
  title: string;
  state: "open" | "closed";
  author: IssueUser;
  labels: IssueLabel[];
  assignees: IssueUser[];
  /** Number of comments reported by the host. */
  comments: number;
  body: string;
  reactions: Reaction[];
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
}
export interface IssueComment {
  id: number;
  author: IssueUser;
  body: string;
  reactions: Reaction[];
  htmlUrl: string;
  createdAt: string;
}
export interface IssueList {
  issues: Issue[];
  /** Page number of the next page, or null when the list is complete. */
  next: number | null;
}
export interface IssueDetail {
  issue: Issue;
  comments: IssueComment[];
  /** The host returned more comments than the reader loads at once. */
  commentsTruncated: boolean;
}

/** One downloadable entry of a release: an uploaded asset, a hosted link or a source archive. */
export interface ReleaseAsset {
  /** Stable id inside the release: GitHub asset id, GitLab link id or `source:<format>`. */
  id: string;
  name: string;
  /** Bytes reported by the host, or null when it does not report a size. */
  size: number | null;
  /** Downloads reported by the host, or null when it does not report a count. */
  downloads: number | null;
  contentType: string;
  /** Projector download URL for hosted files; the host URL for external links. */
  url: string;
  /** The browser opens the host instead of downloading through Projector. */
  external: boolean;
  /** The host is still uploading this asset. */
  uploading: boolean;
  /** A source archive generated by the host rather than an attached file. */
  source: boolean;
  /** Digest reported by the host (`sha256:…`) or empty. */
  digest: string;
}
export interface Release {
  /** Host id: a GitHub numeric id or a GitLab tag. */
  id: string;
  tag: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  /** GitLab marks releases scheduled for a future date. */
  upcoming: boolean;
  author: IssueUser;
  createdAt: string;
  releasedAt: string;
  htmlUrl: string;
  /** Attached files or links; generated source archives are not counted. */
  assetCount: number;
  /** Downloads reported by the host, or null when the host does not report them. */
  downloads: number | null;
}
export interface ReleaseList {
  releases: Release[];
  /** Page number of the next page, or null when the list is complete. */
  next: number | null;
  /** Tag the host considers the latest release, or empty when it has no such notion. */
  latestTag: string;
}
export interface ReleaseDetail {
  release: Release;
  body: string;
  /** Attached files, links and generated source archives. */
  assets: ReleaseAsset[];
}

export interface Discussion {
  number: number;
  title: string;
  closed: boolean;
  /** An answer was marked in a Q&A discussion. */
  answered: boolean;
  author: IssueUser;
  category: { name: string; emoji: string };
  labels: IssueLabel[];
  /** Number of top-level comments reported by the host. */
  comments: number;
  upvotes: number;
  body: string;
  reactions: Reaction[];
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
}
export interface DiscussionList {
  discussions: Discussion[];
  /** Cursor of the next page, or null when the list is complete. */
  next: string | null;
}
export interface DiscussionComment {
  id: number;
  author: IssueUser;
  body: string;
  reactions: Reaction[];
  htmlUrl: string;
  createdAt: string;
  upvotes: number;
  /** Marked as the answer of the discussion. */
  isAnswer: boolean;
  /** Replies are one level deep; the host does not nest further. */
  replies: DiscussionComment[];
  /** The comment has more replies than the reader loads. */
  repliesTruncated: boolean;
}
export interface DiscussionDetail {
  discussion: Discussion;
  comments: DiscussionComment[];
  commentsTruncated: boolean;
}
