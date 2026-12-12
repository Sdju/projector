import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HttpError } from "../http/index.ts";
import { excludePatterns, pathIsExcluded } from "./files-exclude.ts";

export const exec = promisify(execFile);
export const MAX_BYTES = 1024 * 1024;
export { excludePatterns, pathIsExcluded };
export { within, validatePath, location } from "../workspace-image/index.ts";
export function decode(buffer: Buffer) {
  if (buffer.includes(0)) throw new HttpError(415, "Бинарный файл — просмотр текста недоступен");
  return buffer.toString("utf8");
}
export async function pathExcluded(path: string) {
  if (!path || path.split("/").some((part) => !part || part === ".")) return true;
  return pathIsExcluded(path);
}
export async function nameExcluded(name: string) {
  return pathIsExcluded(name);
}
