import { shallowRef } from "vue";

export interface DialogDetail {
  label: string;
  value: string;
  /** Optional short explanation of the field (e.g. argument description). */
  hint?: string;
  /** Render the value in a monospace font (paths, IDs, code). */
  mono?: boolean;
  /** Render multiline / structured text inside a scrollable pre block. */
  multiline?: boolean;
  /** Render a list of short values (e.g. file paths or flags) as compact chips. */
  tags?: string[];
}

export interface DialogExtraAction {
  id: string;
  label: string;
  tone?: "neutral" | "danger";
  hint?: string;
}

export interface ConfirmDialogOptions {
  title: string;
  /** Subtle monospace badge shown next to or under the title (e.g. command id). */
  badge?: string;
  /** Small eyebrow caption above the title (e.g. "Команда Projector от агента"). */
  eyebrow?: string;
  message?: string;
  details?: DialogDetail[];
  items?: string[];
  code?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "neutral" | "danger";
  width?: string;
  extraActions?: DialogExtraAction[];
  signal?: AbortSignal;
}

export interface PromptDialogOptions {
  title: string;
  message?: string;
  placeholder?: string;
  initial?: string;
  inputType?: "text" | "password";
  confirmLabel?: string;
  cancelLabel?: string;
  required?: boolean;
  signal?: AbortSignal;
}

export type DialogRequest =
  | {
      id: number;
      kind: "confirm";
      options: ConfirmDialogOptions;
      resolve: (value: string | null) => void;
    }
  | {
      id: number;
      kind: "prompt";
      options: PromptDialogOptions;
      resolve: (value: string | null) => void;
    };

/**
 * Очередь встроенных диалогов подтверждения и ввода: заменяет системные `window.confirm` и
 * `window.prompt`. Отображается компонентом `UiDialogHost`, подключённым в корне приложения.
 * Поддерживает `AbortSignal`, поэтому просроченные запросы закрываются сами.
 */
export const dialogQueue = shallowRef<DialogRequest[]>([]);
let nextDialogId = 0;

function enqueue<T>(
  build: (id: number, resolve: (value: T) => void) => DialogRequest,
  fallback: T,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.resolve(fallback);
  return new Promise<T>((resolve) => {
    const id = ++nextDialogId;
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      dialogQueue.value = dialogQueue.value.filter((item) => item.id !== id);
      resolve(value);
    };
    const onAbort = () => finish(fallback);
    signal?.addEventListener("abort", onAbort, { once: true });
    dialogQueue.value = [...dialogQueue.value, build(id, finish)];
  });
}

/** Resolves the active (or queued) dialog by id; used by `UiDialogHost`. */
export function resolveDialog(id: number, value: string | null): void {
  const entry = dialogQueue.value.find((item) => item.id === id);
  entry?.resolve(value);
}

/**
 * Показывает диалог с основным действием, отменой и (опционально) дополнительными кнопками.
 * Возвращает `"confirm"`, `id` выбранного `extraAction` или `null` при отмене/истечении `signal`.
 */
export function chooseDialog(options: ConfirmDialogOptions): Promise<string | null> {
  return enqueue<string | null>(
    (id, resolve) => ({ id, kind: "confirm", options, resolve }),
    null,
    options.signal,
  );
}

/** Показывает встроенный диалог подтверждения; возвращает `true` при согласии, иначе `false`. */
export async function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return (await chooseDialog(options)) === "confirm";
}

/** Показывает встроенный диалог ввода строки (в том числе пароля); при отмене возвращает `null`. */
export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
  return enqueue<string | null>(
    (id, resolve) => ({ id, kind: "prompt", options, resolve }),
    null,
    options.signal,
  );
}
