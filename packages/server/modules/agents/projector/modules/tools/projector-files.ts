import { mkdir, open, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { os } from "@ai-projector/core/modules/os/index.ts";
import { listDirectory as listDiscoveryDirectory } from "../../../../projects/index.ts";
import { ripgrepMissing, searchWithoutRipgrep } from "./projector-search.ts";
import { guardWrite, isForbiddenPath, type GuardOptions } from "./projector-guard.ts";

/** Cap for a single read or search payload returned to the model. */
export const FILE_TEXT_LIMIT = 80_000;
const MAX_FILE_BYTES = 2_000_000;

function insideRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Walk up until an existing directory can be realpath'd; used for creating nested files. */
async function resolveExistingAncestor(root: string, start: string): Promise<string> {
  let current = start;
  for (;;) {
    if (!insideRoot(root, current) && current !== root)
      throw new Error("Путь вне проекта или похож на секрет");
    try {
      const full = await realpath(current);
      if (!insideRoot(root, full) && full !== root)
        throw new Error("Путь вне проекта или похож на секрет");
      return full;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = dirname(current);
      if (parent === current) throw new Error("Путь вне проекта или похож на секрет");
      current = parent;
    }
  }
}

export async function resolveInside(
  cwd: string | undefined,
  path: string,
): Promise<{ root: string; full: string; rel: string }> {
  const root = await realpath(resolve(cwd ?? process.cwd()));
  const candidate = resolve(root, path || ".");
  let full: string;
  try {
    full = await realpath(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // New path: pin to an existing ancestor so symlink escapes are still caught.
    const ancestor = await resolveExistingAncestor(root, dirname(candidate));
    const rest = relative(ancestor, candidate);
    if (!rest || rest.split(/[\\/]/).includes(".."))
      throw new Error("Путь вне проекта или похож на секрет");
    full = join(ancestor, rest);
  }
  const nativeRel = relative(root, full) || ".";
  if (
    !insideRoot(root, full) ||
    nativeRel.split(/[\\/]/).includes(".git") ||
    isForbiddenPath(nativeRel, root)
  )
    throw new Error("Путь вне проекта или похож на секрет");
  return { root, full, rel: nativeRel.split(sep).join("/") };
}

function clip(text: string, max = FILE_TEXT_LIMIT): { text: string; truncated: boolean } {
  return text.length > max
    ? { text: `${text.slice(0, max)}\n…`, truncated: true }
    : { text, truncated: false };
}

async function readUtf8File(full: string): Promise<string> {
  const file = await open(full, "r");
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error("Путь указывает не на файл");
    if (info.size > MAX_FILE_BYTES) throw new Error("Файл слишком большой");
    const buffer = await file.readFile();
    if (buffer.includes(0)) throw new Error("Бинарный файл — просмотр текста недоступен");
    return buffer.toString("utf8");
  } finally {
    await file.close();
  }
}

async function overwriteUtf8File(full: string, content: string, original: string): Promise<void> {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES)
    throw new Error("Файл слишком большой для записи");
  if (content.includes("\0")) throw new Error("Бинарный файл недоступен для редактирования");
  if ((await readUtf8File(full)) !== original)
    throw new Error("Файл изменён на диске; прочитай его заново");
  const temporary = resolve(dirname(full), `.projector-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, content, { encoding: "utf8", flag: "wx" });
    if ((await readUtf8File(full)) !== original) {
      throw new Error("Файл изменён на диске; прочитай его заново");
    }
    await rename(temporary, full);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export async function readProjectText(cwd: string | undefined, path: string) {
  const { full, rel } = await resolveInside(cwd, path);
  const text = await readUtf8File(full);
  return { path: rel, ...clip(text) };
}

export async function listProjectDirectory(cwd: string | undefined, path = ".") {
  const { root, full, rel } = await resolveInside(cwd, path);
  const entries = await readdir(full, { withFileTypes: true });
  const items = entries
    .map((entry) => {
      const child = join(full, entry.name);
      const childRel = (relative(root, child) || entry.name).split(sep).join("/");
      return {
        name: entry.name,
        path: childRel,
        type: entry.isDirectory() ? ("dir" as const) : ("file" as const),
        forbidden:
          entry.isSymbolicLink() ||
          childRel.split(/[\\/]/).includes(".git") ||
          isForbiddenPath(childRel, root),
      };
    })
    .filter((item) => !item.forbidden)
    .sort(
      (a, b) => Number(b.type === "dir") - Number(a.type === "dir") || a.name.localeCompare(b.name),
    )
    .slice(0, 200)
    .map(({ forbidden: _forbidden, ...item }) => item);
  return { path: rel, items };
}

export async function searchProject(
  cwd: string | undefined,
  query: string,
  path: string | undefined,
  signal?: AbortSignal,
) {
  const { root, rel } = await resolveInside(cwd, path ?? ".");
  const target = rel;
  const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
  const command = [
    "rg",
    "--no-config",
    "--line-number",
    "--no-heading",
    "--color",
    "never",
    "--max-count",
    "200",
    "--glob",
    quote("!**/.env*"),
    "--glob",
    quote("!**/*.pem"),
    "--glob",
    quote("!**/*.key"),
    "--glob",
    quote("!**/.ssh/**"),
    "-e",
    quote(query),
    quote(target === "." ? "." : target),
  ].join(" ");
  try {
    const result = await os.tools.runBash(command, { cwd: root, signal });
    if (ripgrepMissing(result)) return searchWithoutRipgrep(root, query, target, signal);
    return {
      query,
      path: target,
      exitCode: result.exitCode,
      ...clip(result.stdout || result.stderr),
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return searchWithoutRipgrep(root, query, target, signal);
  }
}

async function writeNewFile(root: string, rel: string, content: string) {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES)
    throw new Error("Файл слишком большой для записи");
  if (content.includes("\0")) throw new Error("Бинарный файл недоступен для редактирования");
  const full = resolve(root, rel);
  if (!insideRoot(root, full)) throw new Error("Путь вне проекта или похож на секрет");
  await mkdir(dirname(full), { recursive: true });
  let file;
  try {
    file = await open(full, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error(
        "Файл уже существует; прочитай его и используй edit_file или write_file заново",
      );
    throw error;
  }
  try {
    await file.writeFile(content, "utf8");
    await file.sync();
  } finally {
    await file.close();
  }
}

export async function writeProjectText(cwd: string | undefined, path: string, content: string) {
  const { root, rel, full } = await resolveInside(cwd, path);
  if (rel === "." || rel.endsWith("/") || rel.endsWith("\\"))
    throw new Error("Укажите путь к файлу, а не к папке");
  let exists = false;
  try {
    const info = await stat(full);
    if (!info.isFile()) throw new Error("Путь указывает не на файл");
    exists = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (exists) {
    const original = await readUtf8File(full);
    await overwriteUtf8File(full, content, original);
    return { path: rel, bytes: Buffer.byteLength(content), created: false };
  }
  await writeNewFile(root, rel, content);
  return { path: rel, bytes: Buffer.byteLength(content), created: true };
}

export async function editProjectText(
  cwd: string | undefined,
  path: string,
  oldString: string,
  newString: string,
  replaceAll = false,
) {
  if (!oldString) throw new Error("old_string не должен быть пустым");
  if (oldString === newString) throw new Error("old_string и new_string совпадают");
  const { full, rel } = await resolveInside(cwd, path);
  const original = await readUtf8File(full);
  const occurrences = original.split(oldString).length - 1;
  if (occurrences === 0) throw new Error("old_string не найден в файле");
  if (!replaceAll && occurrences > 1)
    throw new Error(
      `old_string встречается ${occurrences} раз; уточните фрагмент или передайте replace_all`,
    );
  const next = replaceAll
    ? original.split(oldString).join(newString)
    : original.replace(oldString, newString);
  await overwriteUtf8File(full, next, original);
  return {
    path: rel,
    replacements: replaceAll ? occurrences : 1,
    bytes: Buffer.byteLength(next),
  };
}

function isAbsoluteOrHome(path: string) {
  return path.startsWith("~") || path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

export interface FileToolsContext {
  cwd?: string;
  signal?: AbortSignal;
  guard?: GuardOptions;
  /** When false, only read tools are returned (task / side research). Default true for the main chat. */
  writable?: boolean;
}

/** Read-only project tools shared by the main agent and `task`. */
export function createReadFileTools(context: Pick<FileToolsContext, "cwd" | "signal">) {
  return {
    read_file: tool({
      description:
        "Прочитать текстовый файл проекта. Путь относительно корня проекта; секреты и выход за проект запрещены.",
      inputSchema: z.object({
        path: z.string().describe("Путь к файлу относительно проекта"),
      }),
      execute: async ({ path }) => readProjectText(context.cwd, path),
    }),
    list_directory: tool({
      description:
        "Показать содержимое папки проекта: имена файлов и папок. Секреты пропускаются. Абсолютный путь или ~/… — обзор каталога вне дерева проекта (для поиска приложений).",
      inputSchema: z.object({
        path: z
          .string()
          .optional()
          .describe(
            "Папка относительно проекта или абсолютный путь / ~/…; по умолчанию корень проекта",
          ),
      }),
      execute: async ({ path }) => {
        const target = path ?? ".";
        if (isAbsoluteOrHome(target)) return listDiscoveryDirectory(target);
        return listProjectDirectory(context.cwd, target);
      },
    }),
    search: tool({
      description:
        "Найти текст в проекте (ripgrep, а без него встроенный поиск). Возвращает строки с путями и номерами; секреты исключены.",
      inputSchema: z.object({
        query: z.string().min(1).max(500),
        path: z
          .string()
          .optional()
          .describe("Папка или файл относительно проекта; по умолчанию корень"),
      }),
      execute: async ({ query, path }) => searchProject(context.cwd, query, path, context.signal),
    }),
  };
}

/** Project file tools for the main Projector chat, including write/edit with approval. */
export function createFileTools(context: FileToolsContext) {
  const readable = createReadFileTools(context);
  if (context.writable === false) return readable;
  const guard = context.guard ?? { trusting: false };
  return {
    ...readable,
    write_file: tool({
      description:
        "Создать или полностью перезаписать текстовый файл в проекте. Для точечной правки существующего файла предпочтительнее edit_file. Секреты и выход за проект запрещены.",
      inputSchema: z.object({
        path: z.string().describe("Путь к файлу относительно проекта"),
        content: z.string().describe("Полное новое содержимое файла"),
      }),
      execute: async ({ path, content }) => {
        await guardWrite(guard, { tool: "write_file", path, detail: content });
        return writeProjectText(context.cwd, path, content);
      },
    }),
    edit_file: tool({
      description:
        "Точечно заменить фрагмент в текстовом файле проекта (old_string → new_string). По умолчанию old_string должен встречаться ровно один раз; replace_all заменяет все вхождения.",
      inputSchema: z.object({
        path: z.string().describe("Путь к файлу относительно проекта"),
        old_string: z.string().describe("Точный фрагмент, который нужно заменить"),
        new_string: z.string().describe("На что заменить"),
        replace_all: z
          .boolean()
          .optional()
          .describe("Заменить все вхождения old_string; по умолчанию false"),
      }),
      execute: async ({ path, old_string, new_string, replace_all }) => {
        await guardWrite(guard, {
          tool: "edit_file",
          path,
          detail: `--- old\n${old_string}\n+++ new\n${new_string}`,
        });
        return editProjectText(context.cwd, path, old_string, new_string, replace_all === true);
      },
    }),
  };
}
