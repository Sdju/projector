/**
 * Записи Projector, которые перетаскивают внутри окна: дерево файлов, изменения и история
 * Git отдают один формат, а вкладки, терминал и чат читают его одинаково.
 */
export const projectorDragType = "application/x-projector-tree-entry";

export interface ProjectorDragEntry {
  projectId: string;
  path: string;
  /** Выбранные записи: у одиночной строки — она сама. */
  paths: string[];
  /** Источник изменения: diff индекса (`true`) или рабочей копии (`false`). */
  staged?: boolean;
  /** Коммит истории: вкладка открывается как diff этого коммита. */
  commit?: string;
}

/** Кладёт запись во внутренний drag; вызывать синхронно из `dragstart`. */
export function setProjectorDrag(data: DataTransfer, entry: ProjectorDragEntry): void {
  data.setData(projectorDragType, JSON.stringify(entry));
}

export interface DownloadDragOptions {
  url: string;
  filename: string;
  mime?: string;
  /** Базовый URL для преобразования относительного адреса (по умолчанию `location.href`). */
  baseUrl?: string;
}

/** Безопасное имя для DownloadURL и всех трёх ОС (Windows, macOS, Linux): без `:`, разделителей и спецсимволов. */
export function sanitizeDragFilename(value: string, fallback = "download"): string {
  let clean = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    clean += code < 0x20 || code === 0x7f || /[:/\\<>|?*"']/.test(character) ? "_" : character;
  }
  clean = Array.from(clean.trim().replace(/[. ]+$/, ""))
    .slice(0, 180)
    .join("");
  return clean || fallback;
}

/** Имя файла или ZIP-архива для выгрузки выбранных записей в проводник системы. */
export function downloadDragName(paths: readonly string[], archive: boolean): string {
  const first = paths[0]?.split("/").filter(Boolean).at(-1) || "download";
  if (!archive) return sanitizeDragFilename(first);
  if (paths.length <= 1) return sanitizeDragFilename(`${first}.zip`, "archive.zip");
  return sanitizeDragFilename(`${first}-${paths.length}.zip`, "files.zip");
}

/**
 * Регистрирует выгрузку файла в проводник ОС через Chromium `DownloadURL` (`mime:name:absoluteUrl`).
 * Работает одинаково на Windows, macOS и Linux, а через `deviceUrl` — и для удалённых устройств Hub.
 */
export function setDownloadDrag(data: DataTransfer, options: DownloadDragOptions): boolean {
  if (!options.url) return false;
  let absolute: URL;
  try {
    const base = options.baseUrl ?? globalThis.location?.href;
    absolute = base ? new URL(options.url, base) : new URL(options.url);
  } catch {
    return false;
  }
  if (absolute.protocol !== "http:" && absolute.protocol !== "https:") return false;
  const mime =
    (options.mime || "application/octet-stream").replace(/[:\r\n]/g, "") ||
    "application/octet-stream";
  const filename = sanitizeDragFilename(options.filename);
  data.setData("DownloadURL", `${mime}:${filename}:${absolute.href}`);
  return true;
}

export function isProjectorDrag(data: DataTransfer | null): boolean {
  return !!data?.types.includes(projectorDragType);
}

/** Читает внутренний drag; чужой или битый формат не считается записью проекта. */
export function readProjectorDrag(data: DataTransfer | null): ProjectorDragEntry | undefined {
  const raw = data?.getData(projectorDragType);
  if (!raw) return;
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const { projectId, path, paths, staged, commit } = value;
    if (typeof projectId !== "string" || !projectId) return;
    if (typeof path !== "string" || !path) return;
    const selected = Array.isArray(paths)
      ? paths.filter((item): item is string => typeof item === "string" && !!item)
      : [];
    return {
      projectId,
      path,
      paths: selected.length ? selected : [path],
      ...(typeof staged === "boolean" ? { staged } : {}),
      ...(typeof commit === "string" && commit ? { commit } : {}),
    };
  } catch {
    return;
  }
}
