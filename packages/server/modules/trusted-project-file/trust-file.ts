import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { createJsonStore, InvalidJsonDataError } from "../atomic-files/index.ts";

/** Единый файл решений о доверии: `$XDG_DATA_HOME/projector/trust.json`. */
export const trustFile = () => join(dataDir(), "trust.json");

/** Решение о доверии к файлу проекта: у каждого вида свои поля, `hash` есть всегда. */
export type TrustRecord = { hash: string } & Record<string, string>;

interface TrustDocument {
  version: 1;
  [section: string]: unknown;
}

export interface TrustStoreShape<Entry extends TrustRecord> {
  section: string;
  /** Обязательные строковые поля записи: всё остальное в файле отбрасывается. */
  fields: readonly (keyof Entry & string)[];
  /** Дополнительная проверка разобранной записи, например допустимого решения. */
  valid?: (entry: Entry) => boolean;
  /** Повреждённый файл: обычно доверие просто забывается, devcontainer не угадывает. */
  broken?: "empty" | "throw";
}

export interface TrustStore<Entry extends TrustRecord> {
  /** Все сохранённые решения по настоящим каталогам проектов. */
  read: () => Promise<Record<string, Entry>>;
  entry: (root: string) => Promise<Entry | undefined>;
  entrySync: (root: string) => Entry | undefined;
  /** Заменяет или удаляет решение; запись идёт через очередь этого файла. */
  set: (root: string, entry: Entry | null) => Promise<void>;
  /** Каталоги, у которых уже есть решение. */
  roots: () => Promise<string[]>;
}

/** Файл доверия читается как решения, а не как настройки: чужая форма не должна доверять. */
const BROKEN = "Некорректный файл доверия";

function parseDocument(value: unknown): TrustDocument {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("version" in value) ||
    value.version !== 1
  )
    throw new InvalidJsonDataError(BROKEN);
  return value as TrustDocument;
}

const store = createJsonStore<TrustDocument>({
  file: trustFile,
  empty: () => ({ version: 1 }),
  parse: parseDocument,
  brokenError: BROKEN,
  onUpdateBroken: "reject",
  writeOptions: { ownerOnly: true },
});

function parseEntry<Entry extends TrustRecord>(
  value: unknown,
  shape: TrustStoreShape<Entry>,
): Entry | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const entry: Record<string, string> = {};
  for (const field of shape.fields) {
    const item = record[field];
    // Решение без любого из обязательных полей не описывает просмотренный файл.
    if (typeof item !== "string") return undefined;
    entry[field] = item;
  }
  const parsed = entry as Entry;
  return shape.valid && !shape.valid(parsed) ? undefined : parsed;
}

export function createTrustStore<Entry extends TrustRecord>(
  shape: TrustStoreShape<Entry>,
): TrustStore<Entry> {
  const { section } = shape;
  const strict = shape.broken === "throw";

  function projects(doc: TrustDocument): Record<string, Entry> {
    const rows = doc[section];
    if (rows === undefined) return {};
    if (!rows || typeof rows !== "object" || Array.isArray(rows)) throw new Error(BROKEN);
    const result: Record<string, Entry> = Object.create(null);
    for (const [root, value] of Object.entries(rows)) {
      const entry = parseEntry(value, shape);
      if (entry) result[root] = entry;
    }
    return result;
  }

  async function read(): Promise<Record<string, Entry>> {
    try {
      return projects(await store.read({ onBroken: "reject" }));
    } catch (error) {
      if (strict) throw error;
      return {};
    }
  }

  return {
    read,
    entry: async (root) => (await read())[root],
    entrySync(root) {
      try {
        return projects(parseDocument(JSON.parse(readFileSync(trustFile(), "utf8"))))[root];
      } catch (error) {
        if (!strict || (error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        if (error instanceof SyntaxError) throw new Error(BROKEN);
        throw error;
      }
    },
    roots: async () => Object.keys(await read()),
    async set(root, entry) {
      await store.update((doc) => {
        const rows = projects(doc);
        if (entry) {
          const checked = parseEntry(entry, shape);
          if (!checked) throw new Error(BROKEN);
          rows[root] = checked;
        } else delete rows[root];
        doc[section] = rows;
      });
    },
  };
}
