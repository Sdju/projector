import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { HttpError } from "../../http/index.ts";

/** The database contains no credentials. SQLite releases the lock if a runner exits. */
export async function withCredentialLock<T>(run: () => Promise<T>): Promise<T> {
  const directory = dataDir();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "chatgpt-credential-lock.sqlite"));
  try {
    const deadline = Date.now() + 40_000;
    let locked = false;
    for (;;) {
      try {
        db.exec("BEGIN IMMEDIATE");
        locked = true;
        break;
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5) throw error;
        if (Date.now() >= deadline) throw new HttpError(503, "Хранилище ChatGPT занято");
        await sleep(50);
      }
    }
    try {
      return await run();
    } finally {
      if (locked) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Connection closing below also releases any remaining lock.
        }
      }
    }
  } finally {
    db.close();
  }
}
