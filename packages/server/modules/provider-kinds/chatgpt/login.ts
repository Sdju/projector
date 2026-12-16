import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { CHATGPT_PROVIDER_KIND } from "@ai-projector/core/modules/providers/chatgpt/index.ts";
import { HttpError } from "../../http/index.ts";
import {
  envFallbackFromProcess,
  loadStoredProviders,
  sanitizeProviderId,
} from "../../providers/index.ts";
import {
  assertChatgptKeyring,
  forgetChatgptCredential,
  readChatgptRegistration,
} from "./credentials.ts";
import {
  CHATGPT_CALLBACK_FALLBACK_PORT,
  CHATGPT_CALLBACK_PATH,
  CHATGPT_CALLBACK_PORT,
} from "./constants.ts";
import { assertChatgptUse } from "./access.ts";
import {
  agentHostID,
  applyLogin,
  authorizeURL,
  callbackPage,
  exchange,
  pkce,
  verifyIDToken,
} from "./oauth.ts";

const SESSION_TTL_MS = 10 * 60 * 1_000;

interface LoginSession {
  id: string;
  providerId: string;
  state: string;
  nonce: string;
  verifier: string;
  redirect: string;
  /** Client id of an earlier sign-in; reauthorization reuses it instead of registering again. */
  savedClientID?: string;
  server: Server;
  abort: AbortController;
  exchanging: boolean;
  committing: boolean;
  requireExisting: boolean;
  status: "pending" | "done" | "error";
  error?: string;
  expiresAt: number;
  timer?: NodeJS.Timeout;
}

const sessions = new Map<string, LoginSession>();

export interface ChatgptLoginStart {
  id: string;
  url: string;
  expiresAt: number;
}

export interface ChatgptLoginPoll {
  status: "pending" | "done" | "error";
  providerId?: string;
  error?: string;
}

/** 127.0.0.1, not localhost: the callback contract names the HTTP loopback host explicitly. */
function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off("error", onError);
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
}

async function listenLoopback(server: Server): Promise<number> {
  for (const port of [CHATGPT_CALLBACK_PORT, CHATGPT_CALLBACK_FALLBACK_PORT, 0]) {
    try {
      return await listen(server, port);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || port === 0) throw error;
    }
  }
  throw new Error("Не удалось занять порт для входа ChatGPT");
}

function finish(session: LoginSession, error?: string) {
  if (sessions.get(session.id) !== session || session.status !== "pending") return;
  session.status = error ? "error" : "done";
  session.error = error;
  if (session.timer) clearTimeout(session.timer);
  session.timer = setTimeout(() => sessions.delete(session.id), SESSION_TTL_MS);
  session.timer.unref();
  setImmediate(() => session.server.close());
}

async function handleCallback(session: LoginSession, code: string, clientID: string) {
  const signal = session.abort.signal;
  assertChatgptUse();
  const { credential, idToken } = await exchange(
    code,
    clientID,
    session.redirect,
    session.verifier,
    signal,
  );
  const claims = await verifyIDToken(idToken, clientID, session.nonce);
  await applyLogin(
    session.providerId,
    { ...credential, ...claims },
    session.requireExisting,
    signal,
    () => {
      assertChatgptUse();
      session.committing = true;
    },
  );
}

/** Starts a browser sign-in. The caller opens `url`; the callback lands on this process. */
export async function beginChatgptLogin(providerId: string): Promise<ChatgptLoginStart> {
  assertChatgptUse();
  const id = providerId.trim();
  if (sanitizeProviderId(id) !== id) throw new HttpError(400, "Некорректный id провайдера");
  await assertChatgptKeyring();
  const existing = await loadStoredProviders(envFallbackFromProcess());
  const provider = existing.providers.find((item) => item.id === id);
  if (provider && provider.kind !== CHATGPT_PROVIDER_KIND)
    throw new HttpError(400, "Этот провайдер имеет другой вид");
  const { verifier, challenge } = pkce();
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const hostID = await agentHostID();
  const savedClientID = (await readChatgptRegistration(id))?.clientID;
  for (const session of sessions.values()) {
    if (session.providerId === id) retire(session);
  }
  let session: LoginSession;
  const server = createServer((request, response) => {
    const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
    if (request.method !== "GET" || url?.pathname !== CHATGPT_CALLBACK_PATH) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    if (
      url.searchParams.get("state") !== state ||
      session.exchanging ||
      session.status !== "pending" ||
      session.abort.signal.aborted
    ) {
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        callbackPage("Вход не выполнен", "Обратный вызов не соответствует активной попытке входа"),
      );
      return;
    }
    const error = url.searchParams.get("error_description") ?? url.searchParams.get("error");
    if (error) {
      finish(session, error);
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(callbackPage("Вход не выполнен", error));
      return;
    }
    const code = url.searchParams.get("code");
    const returnedClient = url.searchParams.get("client_id")?.trim() ?? "";
    if (!code) {
      const message = "OpenAI не вернул код";
      finish(session, message);
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(callbackPage("Вход не выполнен", message));
      return;
    }
    const clientID = returnedClient || savedClientID || "";
    if (!clientID) {
      const message = "OpenAI не вернул client id регистрации. Начните вход заново";
      finish(session, message);
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(callbackPage("Вход не выполнен", message));
      return;
    }
    if (savedClientID && returnedClient && returnedClient !== savedClientID) {
      const message = "OpenAI вернул другой client id. Начните вход заново";
      finish(session, message);
      response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      response.end(callbackPage("Вход не выполнен", message));
      return;
    }
    session.exchanging = true;
    void handleCallback(session, code, clientID)
      .then(() => {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(
          callbackPage("Вход выполнен", "Можно закрыть эту страницу и вернуться в Projector."),
        );
        finish(session);
      })
      .catch((cause) => {
        const message = cause instanceof Error ? cause.message : "Не удалось завершить вход";
        response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        response.end(callbackPage("Вход не выполнен", message));
        finish(session, message);
      });
  });
  session = {
    id: randomUUID(),
    providerId: id,
    state,
    nonce,
    verifier,
    redirect: "",
    ...(savedClientID ? { savedClientID } : {}),
    server,
    abort: new AbortController(),
    exchanging: false,
    committing: false,
    requireExisting: !!provider,
    status: "pending",
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  // Register before listening so a poll or a very fast callback always finds the session.
  sessions.set(session.id, session);
  let port: number;
  try {
    port = await listenLoopback(server);
    session.abort.signal.throwIfAborted();
  } catch (error) {
    server.close();
    sessions.delete(session.id);
    throw error;
  }
  session.redirect = `http://127.0.0.1:${port}${CHATGPT_CALLBACK_PATH}`;
  session.timer = setTimeout(() => {
    if (session.status !== "pending" || session.committing) return;
    const message = "Вход не завершён за 10 минут";
    session.abort.abort(new Error(message));
    finish(session, message);
  }, SESSION_TTL_MS);
  session.timer.unref();
  const url = authorizeURL(session.redirect, state, nonce, challenge, hostID, savedClientID);
  return { id: session.id, url, expiresAt: session.expiresAt };
}

export function pollChatgptLogin(id: string): ChatgptLoginPoll {
  const session = sessions.get(id);
  if (!session) throw new HttpError(404, "Вход не найден или уже завершён");
  return {
    status: session.status,
    ...(session.status === "done" ? { providerId: session.providerId } : {}),
    ...(session.status === "error" ? { error: session.error ?? "Вход не выполнен" } : {}),
  };
}

function retire(session: LoginSession): void {
  if (session.status === "pending" && session.committing)
    throw new HttpError(409, "Вход ChatGPT уже сохраняется");
  session.abort.abort(new Error("Вход ChatGPT отменён"));
  if (session.timer) clearTimeout(session.timer);
  session.server.close();
  sessions.delete(session.id);
}

export function cancelChatgptLogin(id: string): boolean {
  const session = sessions.get(id);
  if (session?.status === "done") return false;
  if (session) retire(session);
  return true;
}

/** Revokes the token when OpenAI accepts it, then forgets the credential; the provider stays. */
export async function logoutChatgpt(providerId: string): Promise<boolean> {
  const id = providerId.trim();
  if (sanitizeProviderId(id) !== id) throw new HttpError(400, "Некорректный id провайдера");
  for (const session of sessions.values()) {
    if (session.providerId === id) retire(session);
  }
  return forgetChatgptCredential(id);
}
