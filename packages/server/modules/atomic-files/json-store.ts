import { readFile } from "node:fs/promises";
import {
  setAsideBroken,
  withFileLock,
  writeFileAtomic,
  type AtomicWriteOptions,
} from "./primitives.ts";

/**
 * Ошибка неверной структуры валидного JSON. Наследуется от `SyntaxError`, чтобы
 * обрабатывать её так же, как битый JSON.
 */
export class InvalidJsonDataError extends SyntaxError {
  constructor(message = "Invalid JSON structure") {
    super(message);
    this.name = "InvalidJsonDataError";
  }
}

interface JsonStoreOptions<T> {
  file: string | (() => string);
  empty: () => T;
  parse: (raw: unknown, text: string) => T;
  serialize?: (state: T) => string;
  writeOptions?: AtomicWriteOptions;
  brokenError?: string;
  onReadBroken?: (context: { file: string; error: unknown }) => T | Promise<T>;
  onReadError?: () => T;
  onUpdateBroken?: "reject";
  recoverBeforeUpdate?: (context: { error: unknown }) => T;
}

type OperationOptions = { onBroken?: "reject" };

/** Чтение не меняет файл по умолчанию. При записи откладываем повреждённый
 * оригинал только после успешной подготовки нового файла. */
export function createJsonStore<T>(options: JsonStoreOptions<T>) {
  const file = () => (typeof options.file === "function" ? options.file() : options.file);
  const serialize = options.serialize ?? ((state: T) => JSON.stringify(state, null, 2) + "\n");

  async function load(path: string, onReadError?: () => T) {
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return options.empty();
      if (onReadError) return onReadError();
      throw error;
    }
    return options.parse(JSON.parse(text), text);
  }

  function checkBroken(error: unknown, policy?: "reject") {
    if (!(error instanceof SyntaxError)) throw error;
    if (policy === "reject")
      throw options.brokenError ? new Error(options.brokenError, { cause: error }) : error;
  }

  async function read({ onBroken }: OperationOptions = {}): Promise<T> {
    const path = file();
    try {
      return await load(path, options.onReadError);
    } catch (error) {
      checkBroken(error, onBroken);
      return options.onReadBroken ? options.onReadBroken({ file: path, error }) : options.empty();
    }
  }

  async function update(
    mutate: (state: T, ctx: { skipWrite: () => void }) => T | void | Promise<T | void>,
    { onBroken = options.onUpdateBroken }: OperationOptions = {},
  ): Promise<T> {
    const path = file();
    return withFileLock(path, async () => {
      let state: T;
      let beforeReplace: (() => Promise<void>) | undefined;
      try {
        state = await load(path);
      } catch (error) {
        checkBroken(error, onBroken);
        state = options.recoverBeforeUpdate
          ? options.recoverBeforeUpdate({ error })
          : options.empty();
        beforeReplace = async () => {
          await setAsideBroken(path);
        };
      }
      let skip = false;
      const result = await mutate(state, {
        skipWrite: () => {
          skip = true;
        },
      });
      const next = result === undefined ? state : result;
      if (!skip) await writeFileAtomic(path, serialize(next), options.writeOptions, beforeReplace);
      return next;
    });
  }
  return { file, read, update };
}
