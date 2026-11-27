import {
  activeExcludePatterns,
  isExcludedPath,
  pathSearchOptions,
  rankPaths,
  treePageRange,
  type FileContent,
  type FileEntry,
  type FilesExcludeMap,
  type ProjectPath,
  type TreePage,
} from "@ai-projector/core/modules/workspace/index.ts";
import { deviceUrl } from "../../common/utilities/device-url.ts";
import type { FilesProvider, GitProvider, ReadProvider, WorkspaceFeatures } from "./profile.ts";
import type { WorkspaceParams } from "./actions.ts";

/** Отказ провайдера: действие не реализовано для этого источника workspace. */
export const WORKSPACE_ACTION_UNAVAILABLE = "Действие недоступно для этого источника workspace";

const EXCLUDE_CACHE_MS = 5000;
const SNAPSHOT_LISTING_CACHE_LIMIT = 4;
let filesExcludeGeneration = 0;

/** Drop cached `files.exclude` maps after settings change in the client. */
export function invalidateFilesExcludeCache() {
  filesExcludeGeneration++;
}

/** Share the recursive listing across searches in one immutable remote tree. */
export function snapshotPathSearch(
  list: (key: string) => Promise<{ paths: ProjectPath[]; truncated: boolean }>,
) {
  const listings = new Map<string, ReturnType<typeof list>>();
  let excludeCache:
    | { at: number; generation: number; promise: Promise<FilesExcludeMap> }
    | undefined;

  function readExclude(signal?: AbortSignal): Promise<FilesExcludeMap> {
    const now = Date.now();
    if (
      excludeCache &&
      excludeCache.generation === filesExcludeGeneration &&
      now - excludeCache.at < EXCLUDE_CACHE_MS
    )
      return excludeCache.promise;
    const promise = fetch(deviceUrl("/api/ide/files-exclude"), { signal }).then(
      async (response) => {
        if (!response.ok) throw new Error("Не удалось загрузить исключения файлов");
        return ((await response.json()) as { exclude: FilesExcludeMap }).exclude;
      },
    );
    const entry = { at: now, generation: filesExcludeGeneration, promise };
    excludeCache = entry;
    void promise.catch(() => {
      if (excludeCache === entry) excludeCache = undefined;
    });
    return promise;
  }

  return async (key: string, params: WorkspaceParams, signal?: AbortSignal) => {
    const query = params.q ?? "";
    if (query.trim().length > 200) throw new Error("Запрос длиннее 200 символов");
    if (!key) return { paths: [] };
    signal?.throwIfAborted();
    let listing = listings.get(key);
    if (!listing) {
      if (listings.size >= SNAPSHOT_LISTING_CACHE_LIMIT) {
        const oldest = listings.keys().next().value;
        if (oldest !== undefined) listings.delete(oldest);
      }
      listing = list(key);
      listings.set(key, listing);
      void listing.catch(() => {
        if (listings.get(key) === listing) listings.delete(key);
      });
    }
    const [{ paths, truncated }, exclude] = await Promise.all([listing, readExclude(signal)]);
    signal?.throwIfAborted();
    const patterns = activeExcludePatterns(exclude);
    const limit = Math.min(200, Math.max(1, Number.parseInt(params.limit, 10) || 30));
    return {
      paths: rankPaths(
        paths.filter(({ path }) => !path.includes("\\") && !isExcludedPath(path, patterns)),
        query,
        limit,
        pathSearchOptions(params),
      ),
      truncated,
    };
  };
}

/**
 * Провайдер нумерованного ресурса (issue, pull request, discussion): действие списка и действие
 * одной записи. Разбор номера остаётся общим, конкретные запросы хост передаёт замыканиями.
 */
export function numberedReadProvider(
  listAction: string,
  itemAction: string,
  noun: string,
  repository: string,
  list: (repository: string, params: WorkspaceParams, signal?: AbortSignal) => Promise<unknown>,
  item: (repository: string, number: number, signal?: AbortSignal) => Promise<unknown>,
): ReadProvider {
  return {
    read(action, params, signal) {
      if (action === listAction) return list(repository, params, signal);
      if (action === itemAction) {
        const number = Number(params.number);
        if (!Number.isInteger(number) || number <= 0) throw new Error(`Укажите номер ${noun}`);
        return item(repository, number, signal);
      }
      throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
    },
  };
}

/** Возможности источника только для чтения: без терминалов, Docker, агента и настроек. */
export const readonlyWorkspaceFeatures: Readonly<WorkspaceFeatures> = Object.freeze({
  terminals: false,
  docker: false,
  agent: false,
  settings: false,
  persist: false,
  externalFiles: false,
});

/** Файлы профиля подключения: корень и пустое дерево, остальное требует авторизации. */
export function connectionFilesProvider(root: () => string, message: string): FilesProvider {
  return {
    assetUrl: () => "",
    async read(action) {
      if (action === "root") return { root: root() };
      if (action === "tree") return { entries: [], truncated: false };
      throw new Error(message);
    },
  };
}

/**
 * История снимка: Git-действия читаются по закреплённому коммиту, рабочей копии нет.
 * `snapshot` возвращает текущие метаданные источника, чтобы обновление ref'а было видно.
 */
export function snapshotGitProvider(options: {
  repository: string;
  snapshot: () => { branch: string; commit: string };
  readGit: (action: string, params: WorkspaceParams, signal?: AbortSignal) => Promise<unknown>;
}): GitProvider {
  return {
    allBranches: false,
    async read(action, params, signal) {
      const snapshot = options.snapshot();
      if (action === "git") return { available: true, branch: snapshot.branch, changes: [] };
      if (action === "gutter") return { available: false, original: "" };
      if (!["log", "commit", "commit-diff"].includes(action))
        throw new Error(WORKSPACE_ACTION_UNAVAILABLE);
      return options.readGit(
        action,
        { ...params, repository: options.repository, sha: snapshot.commit },
        signal,
      );
    },
  };
}

/** Запись дерева снимка так, как её отдают хосты: папка, файл, исполняемый файл или подмодуль. */
export interface SnapshotTreeEntry {
  name: string;
  type: string;
  mode: string;
}

/** Страница дерева снимка: общая сортировка и постраничность, разметка записи одна у всех хостов. */
export function snapshotTreePage(
  entries: SnapshotTreeEntry[],
  folder: string,
  params: WorkspaceParams,
): TreePage {
  const mapped: FileEntry[] = entries.map((entry) => ({
    name: entry.name,
    path: folder ? `${folder}/${entry.name}` : entry.name,
    directory: entry.type === "tree",
    executable: entry.mode === "100755",
    disabled: entry.type === "commit",
  }));
  const page = treePageRange(mapped, folder, params);
  return {
    entries: mapped.slice(page.offset, page.end),
    truncated: page.nextOffset !== null,
    total: page.total,
    nextOffset: page.nextOffset,
  };
}

/** Файл снимка только для чтения; SVG показывается текстом, остальные изображения — как image. */
export function readonlyFileContent(
  path: string,
  file: { content: string; binary?: boolean; size?: number; image?: string | null },
): FileContent & { image: boolean } {
  return {
    path,
    content: file.content,
    binary: file.binary,
    size: file.size,
    readonly: true,
    image: !!file.image && !/\.svg$/i.test(path),
  };
}
