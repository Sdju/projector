import { isAbsolute, relative, resolve, sep, dirname, basename } from "node:path";
import { realpath, open, stat } from "node:fs/promises";
import { HttpError } from "../http/index.ts";
import { trimDriveSlash } from "@ai-projector/core/modules/workspace/index.ts";
export function within(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
export function validatePath(path: string) {
  if (isAbsolute(path) || path.split(/[\\/]/).includes("..") || path.includes("\0"))
    throw new HttpError(403, "Путь должен находиться внутри проекта");
}
export async function location(root: string, path: string) {
  validatePath(path);
  const base = await realpath(root);
  const full = await realpath(resolve(base, path));
  if (!within(base, full)) throw new HttpError(403, "Путь выходит за пределы проекта");
  return full;
}
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
};
/** MIME of an image path; SVG is text and is edited as source, rasters are shown by URL. */
export function imageType(path: string) {
  return IMAGE_TYPES[path.split(".").at(-1)?.toLowerCase() ?? ""];
}
export async function readProjectImage(root: string, path: string) {
  const type = imageType(path);
  if (!type) throw new HttpError(415, "Поддерживаются только изображения");
  const full = await location(root, path);
  if (!(await stat(full)).isFile()) throw new HttpError(400, "Выберите файл");
  const file = await open(full, "r");
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new HttpError(400, "Выберите файл");
    const limit = 8 * 1024 * 1024;
    if (info.size > limit) throw new HttpError(413, "Изображение больше 8 МБ");
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw new HttpError(409, "Изображение изменилось при чтении");
    return { type, content: buffer.subarray(0, bytesRead) };
  } finally {
    await file.close();
  }
}
export async function externalLocation(value: string) {
  const path = trimDriveSlash(value);
  if (!isAbsolute(path) || path.includes("\0"))
    throw new HttpError(400, "Укажите абсолютный путь к файлу");
  const resolved = await realpath(path);
  return { path, root: dirname(resolved), name: basename(resolved) };
}
export async function readExternalImage(value: string) {
  const { root, name } = await externalLocation(value);
  return readProjectImage(root, name);
}
