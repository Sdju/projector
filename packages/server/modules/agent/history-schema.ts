import { chatImageSchema } from "./image-cleanup.ts";

/**
 * Every turn of every version of a chat is a row: `parent` is the turn it follows, so a fork is
 * several rows with one parent. `pick` on the parent (or on `chats` for the first message) is the
 * child the chat currently shows; without it the newest child is shown.
 */
export const historySchema = `
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    pick TEXT,
    revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS turns (
    chat TEXT NOT NULL,
    id TEXT NOT NULL,
    parent TEXT NOT NULL,
    ord INTEGER NOT NULL,
    pick TEXT,
    hash TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (chat, id)
  );
  CREATE INDEX IF NOT EXISTS turns_parent ON turns (chat, parent, ord);
  ${chatImageSchema}
  CREATE TABLE IF NOT EXISTS chat_index (
    chat TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    backend TEXT NOT NULL,
    title TEXT NOT NULL,
    updated TEXT NOT NULL,
    session TEXT
  );
  CREATE INDEX IF NOT EXISTS chat_index_scope ON chat_index (scope, backend, updated);
  CREATE TABLE IF NOT EXISTS job_continuations (
    key TEXT PRIMARY KEY,
    payload TEXT,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS archives (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    title TEXT NOT NULL,
    updated TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    project TEXT NOT NULL DEFAULT '',
    backend TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS archives_scope ON archives (scope, pinned, updated);
`;
