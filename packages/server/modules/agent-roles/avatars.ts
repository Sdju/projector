import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { ROLE_AVATAR_FILE, roleAvatarUrl } from "@ai-projector/core/modules/agent-role/index.ts";

/** Maximum decoded size of an uploaded role avatar image (2 MiB). */
export const ROLE_AVATAR_MAX_BYTES = 2 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** Directory storing uploaded role avatar images: `$XDG_DATA_HOME/projector/agent/role-avatars`. */
export const roleAvatarsDir = () => join(dataDir(), "agent", "role-avatars");

function hasValidMagic(bytes: Buffer, ext: string): boolean {
  if (bytes.length < 4) return false;
  if (ext === "png")
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (ext === "jpg" || ext === "jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (ext === "gif")
    return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
  if (ext === "webp")
    return (
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP"
    );
  return false;
}

/**
 * Validates and saves a base64-encoded raster image as a content-addressed role avatar file.
 * Content-addressing ensures old chat snapshots keep rendering even if a role is edited or deleted.
 */
export async function saveRoleAvatar(
  base64: string,
  mime: string,
): Promise<{ file: string; url: string }> {
  const cleanMime = mime.trim().toLowerCase().split(";")[0] ?? "";
  const ext = MIME_TO_EXT[cleanMime];
  if (!ext) throw new Error("Поддерживаются только изображения PNG, JPEG, WebP и GIF");
  const cleanBase64 = base64.trim();
  if (!cleanBase64) throw new Error("Передайте изображение в base64");
  const bytes = Buffer.from(cleanBase64, "base64");
  if (!bytes.length) throw new Error("Пустое изображение");
  if (bytes.length > ROLE_AVATAR_MAX_BYTES)
    throw new Error("Изображение слишком большое (максимум 2 МБ)");
  if (!hasValidMagic(bytes, ext))
    throw new Error("Содержимое файла не соответствует выбранному формату изображения");
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const file = `${hash}.${ext}`;
  const dir = roleAvatarsDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, file), bytes, { mode: 0o600 });
  return { file, url: roleAvatarUrl(file) };
}

/** Reads an uploaded role avatar file by its validated filename. */
export async function readRoleAvatar(
  file: string,
): Promise<{ bytes: Buffer; mime: string } | undefined> {
  if (!ROLE_AVATAR_FILE.test(file)) return undefined;
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  const mime = EXT_TO_MIME[ext];
  if (!mime) return undefined;
  try {
    const bytes = await readFile(join(roleAvatarsDir(), file));
    return { bytes, mime };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
