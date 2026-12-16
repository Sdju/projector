import type { ProjectRef } from "@ai-projector/core/modules/project/index.ts";

export interface ClientCloneText {
  dialog: string;
  dialogCommand: string;
  dialogDescription: string;
  cloneDescription: string;
  abortDescription: string;
  directoryDescription: string;
  fallback: string;
}

/** Client-side presentation of a hosted Git service; no host rules live in shared components. */
export interface ClientGitHost {
  id: string;
  prefix: string;
  title: string;
  /** "репозиторий" or "проект". */
  noun: string;
  /** Route of a hosted project id. */
  route(ref: ProjectRef): string;
  /** URL of directory suggestions for a partially typed hosted path. */
  suggestionsUrl(path: string, complete: boolean): string;
  /** Command prefix of clone commands, e.g. `ide.github.repository.clone`. */
  cloneCommandPrefix: string;
  cloneScopePrefix: string;
  /** Command that opens the clone dialog. */
  cloneDialogCommand: string;
  clone: ClientCloneText;
  pathBar: {
    /** Hosted path opened when a breadcrumb segment is expanded (e.g. GitHub owner). */
    suggestionPath(segment: ProjectRef, project: ProjectRef): string;
    /** Whether a segment offers the suggestions/siblings menu. */
    canSuggest(path: string): boolean;
    /** Tooltip/aria of the segment arrow. */
    segmentTitle(ref: ProjectRef, path: string, name: string): string;
    /** Heading of the path suggestions dropdown. */
    listingTitle(ref: ProjectRef): string;
    /** Input aria label while editing a hosted path. */
    inputLabel: string;
    /** Heading of the dropdown while editing a hosted path. */
    editTitle: string;
  };
}
