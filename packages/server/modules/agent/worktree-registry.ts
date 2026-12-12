import { historyDatabase } from "./history-store.ts";

function registry() {
  const db = historyDatabase();
  db.exec(`CREATE TABLE IF NOT EXISTS worktree_registry (
 project TEXT NOT NULL, id TEXT NOT NULL, target TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(project,id))`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('worktree_registry') WHERE name='base'").get())
    db.exec("ALTER TABLE worktree_registry ADD COLUMN base TEXT");
  return db;
}
export function registerCopy(project: string, id: string, target: string) {
  registry()
    .prepare("INSERT INTO worktree_registry(project,id,target) VALUES(?,?,?)")
    .run(project, id, target);
}
export function copyRecords(project: string) {
  return registry()
    .prepare("SELECT id,target,pinned,base FROM worktree_registry WHERE project=?")
    .all(project) as unknown as {
    id: string;
    target: string;
    pinned: number;
    base: string | null;
  }[];
}
export function pinCopy(project: string, id: string, pinned: boolean) {
  registry()
    .prepare("UPDATE worktree_registry SET pinned=? WHERE project=? AND id=?")
    .run(Number(pinned), project, id);
}
export function forgetCopy(project: string, id: string) {
  registry().prepare("DELETE FROM worktree_registry WHERE project=? AND id=?").run(project, id);
}

/** The private Git ref disappears with the folder. Preserve the original comparison point. */
export function rememberBase(project: string, id: string, base: string) {
  registry()
    .prepare("UPDATE worktree_registry SET base=? WHERE project=? AND id=?")
    .run(base, project, id);
}
