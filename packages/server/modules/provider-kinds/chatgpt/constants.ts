import { CHATGPT_BASE_URL } from "@ai-projector/core/modules/providers/chatgpt/index.ts";

/** Server-only Sign in with ChatGPT (SIWC) OAuth and API protocol constants. */
export const CHATGPT_ISSUER = "https://auth.openai.com";
export const CHATGPT_AUTHORIZE_URL = `${CHATGPT_ISSUER}/api/accounts/authorize`;
export const CHATGPT_TOKEN_URL = `${CHATGPT_ISSUER}/api/accounts/oauth/token`;
export const CHATGPT_REVOKE_URL = `${CHATGPT_ISSUER}/api/accounts/oauth/revoke`;
export const CHATGPT_JWKS_URL = `${CHATGPT_ISSUER}/.well-known/jwks.json`;
export const CHATGPT_RESOURCE = CHATGPT_BASE_URL;
export const CHATGPT_AGENT_NAME = "Projector";
/** First registration uses this entry point; the callback returns the issued client id. */
export const CHATGPT_DYNAMIC_CLIENT_ID = "dynamic_agent_client";
export const CHATGPT_SCOPE =
  "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
export const CHATGPT_TOKEN_SHARING_SCOPE = "chatgpt.tokens.use.direct";
export const CHATGPT_PLAN_LIMIT_CODE = "subscription_sharing_usage_limit_exceeded";
/** The callback path is fixed; only the port may differ between sign-ins. */
export const CHATGPT_CALLBACK_PATH = "/auth/callback";
export const CHATGPT_CALLBACK_PORT = 1455;
export const CHATGPT_CALLBACK_FALLBACK_PORT = 1457;
