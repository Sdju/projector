/** Credentials passed to a network git command for a hosted repository. */
export interface GitHostSyncAuth {
  username: string;
  tokenEnv: string;
  token: string;
}

/** A repository found by a hosted code host's own search. */
export interface GitHostSearchHit {
  fullName: string;
  description: string;
  private: boolean;
  /** Instance authority for hosts with more than one server; omitted for GitHub. */
  instance?: string;
}
