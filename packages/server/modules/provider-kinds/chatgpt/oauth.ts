import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHATGPT_BASE_URL,
  CHATGPT_PROVIDER_KIND,
  CHATGPT_PROVIDER_NAME,
} from "@ai-projector/core/modules/providers/chatgpt/index.ts";
import { dataDir } from "@ai-projector/core/modules/app-paths/index.ts";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { withFileLock, writeFileAtomic } from "../../atomic-files/index.ts";
import { HttpError } from "../../http/index.ts";
import { envFallbackFromProcess, upsertProviderWithCommit } from "../../providers/index.ts";
import { escapeHtml } from "../../transport/index.ts";
import {
  CHATGPT_AGENT_NAME,
  CHATGPT_AUTHORIZE_URL,
  CHATGPT_DYNAMIC_CLIENT_ID,
  CHATGPT_ISSUER,
  CHATGPT_JWKS_URL,
  CHATGPT_RESOURCE,
  CHATGPT_SCOPE,
  CHATGPT_TOKEN_SHARING_SCOPE,
  CHATGPT_TOKEN_URL,
} from "./constants.ts";
import { commitChatgptCredential, type ChatgptCredential } from "./credentials.ts";
import { fetchChatgptModels } from "./models.ts";
import { chatgptFallbackModels, chatgptModelContext } from "./models.ts";

const HOST_FILE = "chatgpt-host-id";
const jwks = createRemoteJWKSet(new URL(CHATGPT_JWKS_URL));

const base64url = (buffer: Buffer) => buffer.toString("base64url");
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The host is stable for this installation; ChatGPT uses it to separate hosts of one client. */
export async function agentHostID(): Promise<string> {
  const file = join(dataDir(), HOST_FILE);
  return withFileLock(file, async () => {
    const saved = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    if (saved.trim()) return saved.trim();
    const value = `urn:uuid:${randomUUID()}`;
    await writeFileAtomic(file, `${value}\n`, { ownerOnly: true });
    return value;
  });
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export function authorizeURL(
  redirect: string,
  state: string,
  nonce: string,
  challenge: string,
  hostID: string,
  savedClientID?: string,
): string {
  return `${CHATGPT_AUTHORIZE_URL}?${new URLSearchParams({
    client_id: savedClientID ?? CHATGPT_DYNAMIC_CLIENT_ID,
    ...(savedClientID ? {} : { agent_name_hint: CHATGPT_AGENT_NAME }),
    ext_agent_host_id: hostID,
    response_type: "code",
    redirect_uri: redirect,
    scope: CHATGPT_SCOPE,
    resource: CHATGPT_RESOURCE,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: challenge,
  })}`;
}

export function callbackPage(title: string, message: string): string {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:0 1.5rem;color:#1f2328;background:#f6f8fa}h1{font-size:1.25rem}</style>
</head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></body></html>`;
}

export async function exchange(
  code: string,
  clientID: string,
  redirect: string,
  verifier: string,
  signal: AbortSignal,
): Promise<{ credential: ChatgptCredential; idToken: string }> {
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
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        client_id: clientID,
        code_verifier: verifier,
        resource: CHATGPT_RESOURCE,
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      redirect: "error",
    });
  } catch {
    signal.throwIfAborted();
    throw new HttpError(502, "OpenAI недоступен. Проверьте сеть и попробуйте снова");
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok)
    throw new HttpError(
      400,
      text(body.error) === "invalid_grant"
        ? "Код входа ChatGPT истёк. Начните вход заново"
        : "OpenAI не завершил вход. Попробуйте снова",
    );
  const access = text(body.access_token);
  const refresh = text(body.refresh_token);
  const idToken = text(body.id_token);
  const scope = Array.isArray(body.scope)
    ? body.scope.filter((item): item is string => typeof item === "string")
    : text(body.scope).split(/\s+/).filter(Boolean);
  if (!access || !refresh || !idToken)
    throw new HttpError(400, "OpenAI вернул неполный ответ. Попробуйте снова");
  if (!scope.includes(CHATGPT_TOKEN_SHARING_SCOPE))
    throw new HttpError(
      400,
      "OpenAI не разрешил использовать план ChatGPT. Войдите снова и разрешите использование плана",
    );
  const expiresIn = Number(body.expires_in);
  return {
    idToken,
    credential: {
      access,
      refresh,
      expires:
        Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3_600) * 1_000,
      clientID,
      scopes: scope,
    },
  };
}

export async function verifyIDToken(
  token: string,
  clientID: string,
  nonce: string,
): Promise<{ subject: string; email?: string }> {
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: CHATGPT_ISSUER,
      audience: clientID,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "nonce", "sub"],
    });
    if (payload.nonce !== nonce || !payload.sub) throw new Error("identity");
    const email = text(payload.email) || undefined;
    return {
      subject: payload.sub,
      ...(email ? { email } : {}),
    };
  } catch {
    throw new HttpError(400, "OpenAI вернул недействительный ID token. Попробуйте снова");
  }
}

/** Applies a successful sign-in: the provider row that uses the tokens. */
export async function applyLogin(
  providerId: string,
  credential: ChatgptCredential,
  requireExisting = false,
  signal?: AbortSignal,
  beginCommit: () => void = () => {},
): Promise<void> {
  signal?.throwIfAborted();
  const fetched = await fetchChatgptModels(credential.access, signal);
  signal?.throwIfAborted();
  await upsertProviderWithCommit({
    id: providerId,
    kind: CHATGPT_PROVIDER_KIND,
    name: CHATGPT_PROVIDER_NAME,
    url: CHATGPT_BASE_URL,
    fallback: envFallbackFromProcess(),
    requireExisting,
    commit: (write) =>
      commitChatgptCredential(providerId, credential, async () => {
        signal?.throwIfAborted();
        beginCommit();
        await write();
      }),
    models: (previous) => {
      if (!fetched?.length && previous.length) return previous;
      return (fetched?.length ? fetched : chatgptFallbackModels()).map((id) => {
        const registered = previous.find((item) => item.id === id);
        return registered ?? { id, alias: id, contextTokens: chatgptModelContext(id) };
      });
    },
  });
}
