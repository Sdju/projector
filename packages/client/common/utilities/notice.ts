import { onScopeDispose, shallowRef, watch } from "vue";

export type NoticeKind = "success" | "error";
export type NoticeAnchor = Element | { x: number; y: number } | null | undefined;
export interface Notice {
  id: number;
  kind: NoticeKind;
  text: string;
  /** Точка привязки в координатах окна; тултип появляется над ней. */
  x: number;
  y: number;
  /** Высота привязанного элемента: от неё зависит отступ тултипа. */
  height: number;
}

/**
 * Информационные тултипы: вместо уведомлений сообщают о результате действия рядом с тем,
 * что его вызвало. Успех исчезает сам, ошибка держится дольше и закрывается кликом.
 * Отображает их `UiNoticeHost`, подключённый один раз в корне приложения.
 */
export const notices = shallowRef<Notice[]>([]);
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let counter = 0;

function position(anchor: NoticeAnchor) {
  if (anchor instanceof Element && anchor.isConnected) {
    const rect = anchor.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top, height: rect.height };
  }
  if (anchor && !(anchor instanceof Element)) return { ...anchor, height: 0 };
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) return position(active);
  return { x: window.innerWidth / 2, y: window.innerHeight - 48, height: 0 };
}
export function dismissNotice(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  notices.value = notices.value.filter((notice) => notice.id !== id);
}
export function notify(
  anchor: NoticeAnchor,
  text: string,
  kind: NoticeKind = "success",
  duration = kind === "error" ? 5000 : 1600,
) {
  // Повторное действие на том же элементе заменяет тултип, а не копит стопку.
  const where = position(anchor);
  const stale = notices.value.filter(
    (notice) => Math.abs(notice.x - where.x) < 4 && Math.abs(notice.y - where.y) < 4,
  );
  stale.forEach((notice) => dismissNotice(notice.id));
  const id = ++counter;
  notices.value = [...notices.value.slice(-3), { id, kind, text, ...where }];
  timers.set(
    id,
    setTimeout(() => dismissNotice(id), duration),
  );
  return id;
}
/** Копирует текст и сообщает о результате у `anchor`. Возвращает успех, не бросает. */
export async function copyWithNotice(
  anchor: NoticeAnchor,
  text: string,
  success = "Скопировано",
  failure = "Не удалось скопировать",
) {
  try {
    await navigator.clipboard.writeText(text);
    notify(anchor, success);
    return true;
  } catch {
    notify(anchor, failure, "error");
    return false;
  }
}

export interface Toast {
  id: number;
  /** Короткий заголовок карточки: «Ошибка». */
  title: string;
  /** Что именно выполнялось: название команды, если оно известно. */
  hint?: string;
  /** Подробности: строки вывода Git или текст ошибки, по строке на сообщение. */
  text: string;
  /** Что можно сделать с ошибкой прямо из карточки (например, обновить данные). */
  action?: { label: string; run: () => void };
}

/** Уведомление об ошибке, сохранённое в «Работах», даже если карточка уже закрылась. */
export interface Failure {
  id: number;
  title: string;
  hint?: string;
  text: string;
  at: number;
}

export interface ErrorContext {
  /** Заголовок карточки; по умолчанию «Ошибка». */
  title?: string;
  /** Подпись о том, что не удалось: название команды или действие панели. */
  hint?: string;
  /** Дублировать ошибку в «Работах». По умолчанию да. */
  remember?: boolean;
}

/**
 * Строки ошибки для карточки: Git пишет по сообщению на строку, а каждая строка начинается
 * с `error:`; в карточке с заголовком «Ошибка» этот префикс только мешает. Пустые строки,
 * повторы и лишние отступы убираются, порядок сообщений сохраняется.
 */
export function errorText(raw: string): string {
  const seen = new Set<string>();
  const lines = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => trimPrefix(line.trim()))
    .filter((line) => {
      if (!line || seen.has(line)) return false;
      seen.add(line);
      return true;
    });
  return lines.join("\n");
}

/** `remote: error:`, `error:`, `fatal:`, `ошибка:` — подпись строки, а не её содержание. */
const ERROR_PREFIX = /^(?:(?:remote|ошибка)\s*:\s*)?(?:error|fatal|ошибка)\s*:\s*/i;

function trimPrefix(line: string) {
  let text = line;
  let match = ERROR_PREFIX.exec(text);
  while (match) {
    text = text.slice(match[0].length).trimStart();
    match = ERROR_PREFIX.exec(text);
  }
  return text;
}

/**
 * Ошибки панелей и команд: карточки в углу окна поверх интерфейса. Не двигают вёрстку, всегда
 * закрываются (крестик, а со временем — сами) и при необходимости предлагают действие.
 */
export const toasts = shallowRef<Toast[]>([]);
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
type ToastHold = "pointer" | "focus";
const toastHolds = new Map<number, Set<ToastHold>>();

export function dismissToast(id: number) {
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  toastHolds.delete(id);
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}
/** Останавливает автоскрытие, пока курсор или фокус на карточке. */
export function holdToast(id: number, reason: ToastHold) {
  if (!toastTimers.has(id)) return;
  const holds = toastHolds.get(id) ?? new Set<ToastHold>();
  holds.add(reason);
  toastHolds.set(id, holds);
  clearTimeout(toastTimers.get(id));
}
/** Снова запускает автоскрытие, когда на карточке нет ни курсора, ни фокуса. */
export function releaseToast(id: number, reason: ToastHold) {
  const holds = toastHolds.get(id);
  if (!holds?.delete(reason) || holds.size) return;
  toastHolds.delete(id);
  toastTimers.set(
    id,
    setTimeout(() => dismissToast(id), 6000),
  );
}

const FAILURES_KEY = "projector:failures:v1";
const FAILURES_LIMIT = 20;
const FAILURE_TTL = 24 * 60 * 60 * 1000;
let failureCounter = 0;
let failuresLoaded = false;

/** Ошибки этой вкладки: не заменяют работы агентов, а остаются на виду после закрытия карточки. */
export const failures = shallowRef<Failure[]>([]);

function storage(): Storage | undefined {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    // Storage can be blocked by browser settings; the inbox then lives in memory.
    return undefined;
  }
}

function isFailure(value: unknown): value is Failure {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "number" &&
    typeof entry.at === "number" &&
    typeof entry.title === "string" &&
    typeof entry.text === "string" &&
    (entry.hint === undefined || typeof entry.hint === "string")
  );
}

function loadFailures() {
  if (failuresLoaded) return;
  failuresLoaded = true;
  try {
    const raw = storage()?.getItem(FAILURES_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    const entries = parsed.filter(isFailure).filter((entry) => now - entry.at < FAILURE_TTL);
    failures.value = entries.slice(0, FAILURES_LIMIT);
    for (const entry of entries) failureCounter = Math.max(failureCounter, entry.id);
  } catch {
    // A broken value must not break the app; the next error overwrites it.
  }
}

function saveFailures() {
  try {
    storage()?.setItem(FAILURES_KEY, JSON.stringify(failures.value));
  } catch {
    // Storage may be full; the list still works in memory.
  }
}

function rememberFailure(title: string, hint: string | undefined, text: string) {
  loadFailures();
  failureCounter += 1;
  failures.value = [
    { id: failureCounter, title, hint, text, at: Date.now() },
    ...failures.value.filter((entry) => entry.text !== text || entry.hint !== hint),
  ].slice(0, FAILURES_LIMIT);
  saveFailures();
}

export function dismissFailure(id: number) {
  loadFailures();
  failures.value = failures.value.filter((entry) => entry.id !== id);
  saveFailures();
}

export function clearFailures() {
  loadFailures();
  failures.value = [];
  saveFailures();
}

export function reportError(
  text: string,
  action?: Toast["action"],
  duration = 15000,
  context: ErrorContext = {},
) {
  const clean = errorText(text) || "Неизвестная ошибка";
  const title = context.title?.trim() || "Ошибка";
  const hint = context.hint?.trim() || undefined;
  // Та же ошибка не копится: её карточка заменяется и живёт заново.
  toasts.value
    .filter((toast) => toast.text === clean && toast.hint === hint)
    .forEach((toast) => dismissToast(toast.id));
  // Одновременно видны не больше трёх карточек; у вытесненной снимаем таймер.
  toasts.value.slice(0, -2).forEach((toast) => dismissToast(toast.id));
  const id = ++counter;
  toasts.value = [...toasts.value, { id, title, hint, text: clean, action }];
  toastTimers.set(
    id,
    setTimeout(() => dismissToast(id), duration),
  );
  if (context.remember !== false) rememberFailure(title, hint, clean);
  return id;
}
/** Показывает ошибку из `source` карточкой, пока она не закрыта; сброс `source` убирает карточку. */
export function toastErrors(source: () => string, action?: Toast["action"]) {
  let shown = 0;
  watch(
    source,
    (text) => {
      if (shown) dismissToast(shown);
      shown = text ? reportError(text, action) : 0;
    },
    { immediate: true },
  );
  onScopeDispose(() => shown && dismissToast(shown));
}

loadFailures();
