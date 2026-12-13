import { deviceBase, deviceUrl } from "./device-url.ts";
import { promptDialog } from "./dialog.ts";
let currentPassword: string | null = null;

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Оригинальный fetch, захваченный один раз до переопределения window.fetch.
 * Глобальный символ защищает от повторной обёртки при HMR-перезагрузке модуля.
 */
const NATIVE_FETCH = Symbol.for("projector.native-fetch");
const fetchHost = globalThis as unknown as Record<symbol, unknown>;
const nativeFetch =
  (fetchHost[NATIVE_FETCH] as FetchLike | undefined) ??
  (fetchHost[NATIVE_FETCH] = globalThis.fetch.bind(globalThis) as FetchLike);

/** Password is held in memory; HTTP resources use the server's HttpOnly session cookie. */
export function lanPassword(): string | null {
  return currentPassword;
}

export function setLanPassword(value: string): void {
  currentPassword = value;
}

export function clearLanPassword(): void {
  currentPassword = null;
}

function isSameOrigin(url: string): boolean {
  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

let hubRedirecting = false;
let promptPending: Promise<string | null> | null = null;

function requestPassword(): Promise<string | null> {
  promptPending ??= promptDialog({
    title: "Пароль доступа",
    message: "Projector защищён паролем. Введите пароль доступа:",
    inputType: "password",
    confirmLabel: "Войти",
    required: true,
  }).finally(() => {
    promptPending = null;
  });
  return promptPending;
}

/**
 * fetch с Bearer-токеном для запросов на свой origin. Только явный LAN challenge
 * запрашивает пароль; 401 от GitHub/провайдеров возвращаются вызывающему коду.
 */
export async function authedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const original =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const scoped = deviceUrl(original);
  if (scoped !== original) input = input instanceof Request ? new Request(scoped, input) : scoped;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!isSameOrigin(url)) return nativeFetch(input, init);

  const headers = () => {
    const result = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const token = lanPassword();
    if (token) result.set("Authorization", `Bearer ${token}`);
    return result;
  };

  let response = await nativeFetch(input, { ...init, headers: headers() });
  if (
    response.status === 401 &&
    response.headers.get("WWW-Authenticate") === 'Bearer realm="Projector LAN"'
  ) {
    const password = await requestPassword();
    if (password) {
      setLanPassword(password);
      const retry = new Headers(init?.headers);
      retry.set("Authorization", `Bearer ${password}`);
      response = await nativeFetch(input, { ...init, headers: retry });
    }
  }
  if (
    deviceBase() &&
    !hubRedirecting &&
    response.status === 401 &&
    response.headers.get("WWW-Authenticate") === 'Session realm="Projector Hub"'
  ) {
    hubRedirecting = true;
    location.assign(
      `/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`,
    );
  }
  return response;
}
