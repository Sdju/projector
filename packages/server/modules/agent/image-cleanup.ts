import type { DatabaseSync } from "node:sqlite";
import { removeObject } from "../artifact-store/index.ts";

export const chatImageSchema = `
  CREATE INDEX IF NOT EXISTS turns_id ON turns (id);
  CREATE TABLE IF NOT EXISTS chat_images (
    project TEXT NOT NULL, turn TEXT NOT NULL, source TEXT NOT NULL,
    hash TEXT NOT NULL, mime TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY (project, turn, source)
  );
  CREATE INDEX IF NOT EXISTS chat_images_turn ON chat_images(turn);
  CREATE TRIGGER IF NOT EXISTS chat_image_release AFTER DELETE ON turns
    WHEN NOT EXISTS (SELECT 1 FROM turns WHERE id=OLD.id) BEGIN
    UPDATE chat_images SET created=unixepoch()*1000 WHERE turn=OLD.id;
  END;
  CREATE INDEX IF NOT EXISTS chat_images_hash ON chat_images(hash);
`;

const grace = 24 * 60 * 60 * 1000;
const lastRun = new WeakMap<DatabaseSync, number>();

/** A turn can move between live history and archives, or be shared by forks. */
export function pruneChatImages(db: DatabaseSync, now = Date.now()) {
  if (now - (lastRun.get(db) ?? 0) < 60 * 60 * 1000) return;
  lastRun.set(db, now);
  db.exec("BEGIN IMMEDIATE");
  try {
    const removed = db
      .prepare(`DELETE FROM chat_images WHERE rowid IN (
          SELECT rowid FROM chat_images WHERE created < ?
          AND NOT EXISTS (SELECT 1 FROM turns WHERE id=chat_images.turn) LIMIT 128
        ) RETURNING hash`)
      .all(now - grace);
    const referenced = db.prepare("SELECT 1 FROM chat_images WHERE hash=? LIMIT 1");
    for (const hash of new Set(removed.map((row) => String(row.hash)))) {
      if (!referenced.get(hash)) removeObject(hash);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
