import { readFile } from "node:fs/promises";
import {
  setAsideBroken,
  withFileLock,
  writeFileAtomic,
  type AtomicWriteOptions,
} from "./primitives.ts";

/**
 * Ошибка неверной структуры валидного JSON. Наследуется от `SyntaxError`, чтобы
 * стандартная классификация `isBroken` обрабатывала её так же, как битый JSON.
 */
export class InvalidJsonDataError extends SyntaxError {
  constructor(message = "Invalid JSON structure") {
    super(message);
    this.name = "InvalidJsonDataError";
  }
}

export interface JsonStoreBrokenContext {
  file: string;
  error: unknown;
}

export interface JsonStoreReadErrorContext {
  file: string;
  error: unknown;
}

export type JsonStoreReadBrokenPolicy<T> =
  | "empty"
  | "reject"
  | ((context: JsonStoreBrokenContext) => T | Promise<T>);

export type JsonStoreUpdateBrokenPolicy<T> =
  | "set-aside"
  | "reject"
  | ((context: JsonStoreBrokenContext) => T | Promise<T>);

export interface JsonStoreSetAsideInfo {
  file: string;
  backup: string | undefined;
  error: unknown;
}

export interface JsonStoreOptions<T> {
  /** Путь к файлу или ленивая функция (для динамического `dataDir()`). */
  file: string | (() => string);
  /** Начальное состояние при отсутствии файла (`ENOENT`) или после `set-aside`. */
  empty: () => T;
  /** Разбор распарсенного JSON в доменное состояние. При неверной структуре бросает `InvalidJsonDataError`. */
  parse: (raw: unknown, text: string) => T;
  /** Сериализация состояния; по умолчанию `JSON.stringify(state, null, 2) + "\n"`. */
  serialize?: (state: T) => string;
  /** Опции `writeFileAtomic` по умолчанию. */
  writeOptions?: AtomicWriteOptions;
  /** Определяет, считается ли ошибка разбора повреждением данных. По умолчанию `error instanceof SyntaxError`. */
  isBroken?: (error: unknown) => boolean;
  /** Сообщение или фабрика ошибки при `onBroken: "reject"`. */
  brokenError?: string | ((context: JsonStoreBrokenContext) => Error);
  /** Политика при повреждённом файле во время `read()`. По умолчанию `"empty"` (без сайд-эффектов на диск). */
  onReadBroken?: JsonStoreReadBrokenPolicy<T>;
  /** Политика при повреждённом файле во время `update()`. По умолчанию `"set-aside"`. */
  onUpdateBroken?: JsonStoreUpdateBrokenPolicy<T>;
  /** Для set-aside позволяет восстановить часть данных вместо empty(), сохранив оригинал. */
  recoverBeforeUpdate?: (context: JsonStoreBrokenContext) => T;
  /** Кастомная обработка системных ошибок чтения ФС (кроме `ENOENT`). По умолчанию ошибка пробрасывается. */
  onReadError?: (context: JsonStoreReadErrorContext) => T | Promise<T>;
  /** Кастомный перенос повреждённого файла вместо стандартного `setAsideBroken`. */
  setAside?: (file: string) => Promise<string | undefined>;
  /** Хук после успешного переноса повреждённого файла (например, для логирования). */
  onSetAside?: (info: JsonStoreSetAsideInfo) => void | Promise<void>;
}

export interface JsonStoreReadOptions<T> {
  onBroken?: JsonStoreReadBrokenPolicy<T>;
  onReadError?: (context: JsonStoreReadErrorContext) => T | Promise<T>;
}

export interface JsonStoreUpdateOptions<T> {
  onBroken?: JsonStoreUpdateBrokenPolicy<T>;
  writeOptions?: AtomicWriteOptions;
}

export interface JsonStoreUpdateContext {
  file: string;
  /** `true`, если исходный файл был повреждён и будет перенесён в копию перед записью. */
  wasBroken: boolean;
  /** Отменяет запись на диск (и перенос повреждённого файла), если мутация решила ничего не менять. */
  skipWrite: () => void;
}

export interface JsonStore<T> {
  file: () => string;
  read: (options?: JsonStoreReadOptions<T>) => Promise<T>;
  update: (
    mutate: (state: T, ctx: JsonStoreUpdateContext) => T | void | Promise<T | void>,
    options?: JsonStoreUpdateOptions<T>,
  ) => Promise<T>;
}

const defaultSerialize = (state: unknown) => `${JSON.stringify(state, null, 2)}\n`;
const defaultIsBroken = (error: unknown) => error instanceof SyntaxError;

function buildBrokenError(
  factory: JsonStoreOptions<unknown>["brokenError"],
  context: JsonStoreBrokenContext,
): Error {
  if (typeof factory === "function") return factory(context);
  if (typeof factory === "string") return new Error(factory, { cause: context.error });
  if (context.error instanceof Error) return context.error;
  return new InvalidJsonDataError("Broken JSON file");
}

/**
 * Безопасное JSON-хранилище поверх `writeFileAtomic`, `setAsideBroken` и `withFileLock`:
 * - различает `ENOENT`, повреждение JSON/структуры и системные ошибки ФС;
 * - `read()` по умолчанию не мутирует диск;
 * - `update()` сериализует доступ по файлу и переносит повреждённый файл только перед реальной записью.
 */
export function createJsonStore<T>(options: JsonStoreOptions<T>): JsonStore<T> {
  const resolveFile =
    typeof options.file === "function" ? options.file : () => options.file as string;
  const serialize = options.serialize ?? defaultSerialize;
  const isBroken = options.isBroken ?? defaultIsBroken;
  const setAside = options.setAside ?? setAsideBroken;

  async function read(readOptions: JsonStoreReadOptions<T> = {}): Promise<T> {
    const file = resolveFile();
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return options.empty();
      const onReadError = readOptions.onReadError ?? options.onReadError;
      if (onReadError) return onReadError({ file, error });
      throw error;
    }
    try {
      return options.parse(JSON.parse(text), text);
    } catch (error) {
      if (!isBroken(error)) throw error;
      const policy = readOptions.onBroken ?? options.onReadBroken ?? "empty";
      if (policy === "empty") return options.empty();
      if (policy === "reject") throw buildBrokenError(options.brokenError, { file, error });
      return policy({ file, error });
    }
  }

  async function update(
    mutate: (state: T, ctx: JsonStoreUpdateContext) => T | void | Promise<T | void>,
    updateOptions: JsonStoreUpdateOptions<T> = {},
  ): Promise<T> {
    const file = resolveFile();
    return withFileLock(file, async () => {
      let state: T;
      let beforeReplace: (() => Promise<void>) | undefined;

      let text: string | undefined;
      try {
        text = await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }

      if (text === undefined) {
        state = options.empty();
      } else {
        try {
          state = options.parse(JSON.parse(text), text);
        } catch (error) {
          if (!isBroken(error)) throw error;
          const policy = updateOptions.onBroken ?? options.onUpdateBroken ?? "set-aside";
          if (policy === "reject") throw buildBrokenError(options.brokenError, { file, error });
          if (policy === "set-aside") {
            state = options.recoverBeforeUpdate
              ? options.recoverBeforeUpdate({ file, error })
              : options.empty();
            beforeReplace = async () => {
              const backup = await setAside(file);
              await options.onSetAside?.({ file, backup, error });
            };
          } else {
            state = await policy({ file, error });
          }
        }
      }

      let shouldWrite = true;
      const returned = await mutate(state, {
        file,
        wasBroken: !!beforeReplace,
        skipWrite: () => {
          shouldWrite = false;
        },
      });
      const next = returned === undefined ? state : returned;
      if (!shouldWrite) return next;

      const writeOptions = updateOptions.writeOptions
        ? { ...options.writeOptions, ...updateOptions.writeOptions }
        : options.writeOptions;
      await writeFileAtomic(file, serialize(next), writeOptions, beforeReplace);
      return next;
    });
  }

  return { file: resolveFile, read, update };
}
