import { historyDatabase, loadHistory, saveHistory, type ChatIndex } from "./history-store.ts";

/**
 * Moves a chat to another key with its turns, settings and images. The native session is cut off:
 * it was opened in the previous working folder. `false` when `to` already holds a chat.
 */
export function moveHistory(from: string, to: string, index?: ChatIndex): boolean {
  const db = historyDatabase();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (db.prepare("SELECT 1 FROM chats WHERE id = ?").get(to)) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare(
      `UPDATE chat_images SET project = ? WHERE turn IN (SELECT id FROM turns WHERE chat = ?)`,
    ).run(index?.project ?? "", from);
    db.prepare("UPDATE turns SET chat = ? WHERE chat = ?").run(to, from);
    db.prepare("UPDATE chats SET id = ? WHERE id = ?").run(to, from);
    db.prepare("DELETE FROM chat_index WHERE chat = ?").run(from);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const turns = loadHistory(to) ?? [];
  const last = turns.findLast((turn) => turn.role === "assistant");
  if (last) last.detached = true;
  saveHistory(to, turns, index);
  return true;
}

/** Re-keys every backend's chat `<backend>:<from>:<chatId>` to the project `to` (empty: none). */
export function moveProjectChat(chatId: string, from: string, to: string): number {
  if (from === to) return 0;
  const suffix = `:${from}:${chatId}`;
  const rows = historyDatabase()
    .prepare("SELECT id FROM chats WHERE substr(id, -length(?)) = ?")
    .all(suffix, suffix) as unknown as { id: string }[];
  let moved = 0;
  for (const { id } of rows) {
    const backend = id.slice(0, -suffix.length);
    if (!backend || backend.includes(":")) continue;
    const index = to ? { project: to, backend } : undefined;
    if (moveHistory(id, `${backend}:${to}:${chatId}`, index)) moved += 1;
  }
  return moved;
}
