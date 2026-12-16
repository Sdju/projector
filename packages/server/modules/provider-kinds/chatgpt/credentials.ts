import { getRequestOrigin } from "../../access/index.ts";
import {
  CHATGPT_RESOURCE,
  CHATGPT_REVOKE_URL,
  CHATGPT_TOKEN_SHARING_SCOPE,
  CHATGPT_TOKEN_URL,
} from "./constants.ts";
import { HttpError } from "../../http/index.ts";
import { setTimeout as sleep } from "node:timers/promises";
import { vault as systemVault } from "../../secrets/index.ts";
import { assertChatgptUse } from "./access.ts";
import { withCredentialLock } from "./credential-lock.ts";

let chatgptVault = systemVault;
/** Test hook: replaces the secret vault. */
export const useChatgptVault = (next: typeof systemVault) => {
  chatgptVault = next;
};

/** Tokens of one provider, kept in the OS keyring; nothing here is ever written to providers.json. */
export interface ChatgptRegistration {
  clientID: string;
  subject?: string;
  email?: string;
}

export interface ChatgptCredential extends ChatgptRegistration {
  access: string;
  refresh: string;
  /** Epoch milliseconds of the access token's expiry. */
  expires: number;
  scopes: string[];
  backgroundAllowed?: boolean;
}

const account = (providerId: string) => `provider-chatgpt:${providerId}`;
const refreshes = new Map<string, Promise<string>>();
const REFRESH_MARGIN_MS = 60_000;
const TERMINAL_REFRESH_ERRORS = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function registrationOf(value: Record<string, unknown>): ChatgptRegistration | undefined {
  const clientID = text(value.clientID);
  if (!clientID) return;
  return {
    clientID,
    ...(text(value.subject) ? { subject: text(value.subject) } : {}),
    ...(text(value.email) ? { email: text(value.email) } : {}),
  };
}

function credentialOf(value: Record<string, unknown>): ChatgptCredential | undefined {
  const access = text(value.access);
  const refresh = text(value.refresh);
  const expires = Number(value.expires);
  const registration = registrationOf(value);
  if (!access || !refresh || !registration || !Number.isFinite(expires)) return;
  return {
    ...registration,
    access,
    refresh,
    expires,
    ...(value.backgroundAllowed === true ? { backgroundAllowed: true } : {}),
    scopes: Array.isArray(value.scopes)
      ? value.scopes.filter((item): item is string => typeof item === "string")
      : [],
  };
}

export async function assertChatgptKeyring(): Promise<void> {
  if ((await chatgptVault.storage()).backend !== "keyring")
    throw new HttpError(
      409,
      "Токен ChatGPT хранится в системном хранилище секретов, оно недоступно",
    );
}

async function readRecord(providerId: string): Promise<Record<string, unknown>> {
  try {
    const raw = await chatgptVault.get(account(providerId), { fresh: true });
    if (!raw) return {};
    try {
      const value: unknown = JSON.parse(raw);
      return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  } catch (error) {
    throw new HttpError(
      409,
      error instanceof Error
        ? `Не удалось прочитать токен ChatGPT: ${error.message}`
        : "Не удалось прочитать токен ChatGPT",
    );
  }
}

export async function readChatgptCredential(
  providerId: string,
): Promise<ChatgptCredential | undefined> {
  return credentialOf(await readRecord(providerId));
}

export async function readChatgptRegistration(
  providerId: string,
): Promise<ChatgptRegistration | undefined> {
  return registrationOf(await readRecord(providerId));
}

export async function hasChatgptCredential(providerId: string): Promise<boolean> {
  return (await chatgptConnection(providerId)).hasApiKey;
}

export async function chatgptConnection(providerId: string): Promise<{
  hasApiKey: boolean;
  account?: string;
  backgroundAllowed?: boolean;
}> {
  try {
    const value = await readRecord(providerId);
    const credential = credentialOf(value);
    const email = getRequestOrigin() === "local" ? registrationOf(value)?.email : undefined;
    return {
      hasApiKey: credential?.scopes.includes(CHATGPT_TOKEN_SHARING_SCOPE) === true,
      ...(email ? { account: email } : {}),
      ...(credential?.backgroundAllowed ? { backgroundAllowed: true } : {}),
    };
  } catch {
    return { hasApiKey: false };
  }
}

export async function setChatgptBackgroundAllowed(
  providerId: string,
  allowed: boolean,
): Promise<void> {
  if (getRequestOrigin() !== "local")
    throw new HttpError(403, "Согласие на фоновые запросы доступно только с локальной машины");
  await withCredentialLock(async () => {
    const credential = await readChatgptCredential(providerId);
    if (!credential?.scopes.includes(CHATGPT_TOKEN_SHARING_SCOPE))
      throw new HttpError(409, "Сначала подключите аккаунт ChatGPT");
    await writeCredential(providerId, { ...credential, backgroundAllowed: allowed });
  });
}

export async function assertChatgptBackgroundAllowed(providerId: string): Promise<void> {
  assertChatgptUse();
  assertBackground(await readChatgptCredential(providerId));
}

function assertBackground(credential?: ChatgptCredential): void {
  if (credential?.backgroundAllowed !== true)
    throw new HttpError(409, "Фоновые запросы по подписке отключены в настройках ChatGPT");
}

export async function saveChatgptCredential(
  providerId: string,
  credential: ChatgptCredential,
): Promise<void> {
  return withCredentialLock(() => writeCredential(providerId, credential));
}

async function writeCredential(
  providerId: string,
  credential: ChatgptRegistration | ChatgptCredential,
): Promise<void> {
  await assertChatgptKeyring();
  await chatgptVault.set(
    account(providerId),
    `Projector: ChatGPT ${providerId}`,
    JSON.stringify(credential),
  );
}

function forgetTokens(providerId: string, { clientID, subject, email }: ChatgptRegistration) {
  return writeCredential(providerId, { clientID, subject, email });
}

export async function clearChatgptCredential(providerId: string): Promise<void> {
  await withCredentialLock(() => chatgptVault.delete(account(providerId)));
}

/** Keep the credential and its provider update together when a sign-in fails to commit. */
export async function commitChatgptCredential(
  providerId: string,
  credential: ChatgptCredential,
  commit: () => Promise<void>,
): Promise<void> {
  await withCredentialLock(async () => {
    const value = await readRecord(providerId);
    const registration = registrationOf(value);
    if (
      registration &&
      (registration.clientID !== credential.clientID ||
        (registration.subject && registration.subject !== credential.subject))
    )
      throw new HttpError(
        409,
        "Аккаунт не совпадает с сохранённым. Для другого аккаунта добавьте отдельного провайдера ChatGPT.",
      );
    const previousCredential = credentialOf(value);
    const previous = previousCredential ?? registration;
    await writeCredential(providerId, {
      ...credential,
      backgroundAllowed: previousCredential?.backgroundAllowed === true,
    });
    try {
      await commit();
    } catch (error) {
      if (previous) await writeCredential(providerId, previous);
      else await chatgptVault.delete(account(providerId));
      throw error;
    }
  });
}

async function revoke(credential: ChatgptCredential): Promise<boolean> {
  const request = () =>
    fetch(CHATGPT_REVOKE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": "Projector",
      },
      body: new URLSearchParams({
        token: credential.refresh,
        token_type_hint: "refresh_token",
        client_id: credential.clientID,
      }),
      signal: AbortSignal.timeout(5_000),
      redirect: "error",
    }).catch(() => undefined);
  let response = await request();
  if (!response || response.status >= 500) {
    await sleep(500);
    response = await request();
  }
  return response?.ok === true;
}

export async function forgetChatgptCredential(providerId: string): Promise<boolean> {
  return withCredentialLock(async () => {
    const credential = await readChatgptCredential(providerId);
    const revoked = !credential || (await revoke(credential));
    if (credential) await forgetTokens(providerId, credential);
    return revoked;
  });
}

/**
 * A valid access token for the provider. Refreshes shortly before expiry; parallel requests and
 * tabs share one refresh, so a rotated refresh token is never spent twice.
 */
export async function chatgptAccessToken(providerId: string, background = false): Promise<string> {
  assertChatgptUse();
  if (background)
    return withCredentialLock(() => {
      assertChatgptUse();
      return once(providerId, true);
    });
  const running = refreshes.get(providerId);
  if (running) return running;
  let task: Promise<string>;
  task = withCredentialLock(() => {
    assertChatgptUse();
    return once(providerId);
  }).finally(() => {
    if (refreshes.get(providerId) === task) refreshes.delete(providerId);
  });
  refreshes.set(providerId, task);
  return task;
}

async function once(providerId: string, background = false): Promise<string> {
  const credential = await readChatgptCredential(providerId);
  if (background) assertBackground(credential);
  if (!credential?.scopes.includes(CHATGPT_TOKEN_SHARING_SCOPE))
    throw new HttpError(401, "ChatGPT не подключён. Войдите снова и разрешите использовать план.");
  if (credential.expires > Date.now() + REFRESH_MARGIN_MS) return credential.access;

  let response: Response;
  try {
    response = await fetch(CHATGPT_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": "Projector",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: credential.refresh,
        client_id: credential.clientID,
        resource: CHATGPT_RESOURCE,
      }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
  } catch {
    throw new HttpError(502, "Не удалось обновить токен ChatGPT: сеть недоступна");
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const access = text(body.access_token);
  if (!response.ok || !access) {
    if (TERMINAL_REFRESH_ERRORS.has(text(body.error))) {
      await forgetTokens(providerId, credential);
      throw new HttpError(401, "Сессия ChatGPT истекла. Войдите снова");
    }
    throw new HttpError(502, "OpenAI не обновил токен ChatGPT");
  }
  const refresh = text(body.refresh_token) || credential.refresh;
  const expiresIn = Number(body.expires_in);
  const credentialNext: ChatgptCredential = {
    ...credential,
    access,
    refresh,
    expires: Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3_600) * 1_000,
    ...(typeof body.scope === "string" && body.scope.trim()
      ? { scopes: body.scope.split(/\s+/).filter(Boolean) }
      : {}),
  };
  if (!credentialNext.scopes.includes(CHATGPT_TOKEN_SHARING_SCOPE)) {
    await forgetTokens(providerId, credential);
    throw new HttpError(401, "Разрешение на использование плана ChatGPT отозвано");
  }
  await writeCredential(providerId, credentialNext);
  return access;
}
