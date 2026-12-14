import { createHash, randomUUID } from "node:crypto";
import { existsSync, renameSync, unlinkSync } from "node:fs";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";

function objectPath(hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Некорректный хеш файла");
  return join(dataDir(), "artifacts", "objects", hash.slice(0, 2), hash.slice(2));
}

export function readObject(hash: string) {
  return readFile(objectPath(hash));
}

/** Publish and reference in the same synchronous step, so collection can't interleave. */
export async function storeObject<T>(content: Buffer, bind: (hash: string) => T): Promise<T> {
  const hash = createHash("sha256").update(content).digest("hex");
  const path = objectPath(hash);
  if (existsSync(path)) return bind(hash);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID();
  let published = false;
  try {
    await writeFile(temp, content, { flag: "wx", mode: 0o600 });
    if (!existsSync(path)) {
      renameSync(temp, path);
      published = true;
    }
    return bind(hash);
  } finally {
    if (!published) await unlink(temp).catch(() => {});
  }
}

export function removeObject(hash: string) {
  try {
    unlinkSync(objectPath(hash));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
