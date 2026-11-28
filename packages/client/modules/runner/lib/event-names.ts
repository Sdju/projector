/** Server-sent events of `/api/events` that pages react to; `open` is reported by the transport. */
export const EVENT_NAMES = [
  "launcher-show",
  "status",
  "file-changed",
  "dir-changed",
  "watch-error",
  "jobs-changed",
  "runs-changed",
  "plugins-changed",
  "trust-notices-changed",
  "hub-devices",
  "hub-activity",
  "terminal-started",
  "agent",
  "secret-show",
  "ide-command-request",
  "ide-command-cancel",
] as const;
