import { isHubRequest, hubAccessAllowed } from "./hub.ts";
import type { IncomingMessage } from "node:http";
import { BlockList, isIP } from "node:net";
import { readNetworkMode } from "@ai-projector/core/modules/app-paths/index.ts";
import { isOpaqueDeviceProxyRead } from "@ai-projector/core/modules/browser/index.ts";
import { hasLanPassword, verifyLanPassword } from "./password.ts";
import { validLanSession } from "./session.ts";
import { readHotState, setHotState } from "../hot-state/index.ts";

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const loopbackAddresses = new BlockList();
loopbackAddresses.addSubnet("127.0.0.0", 8, "ipv4");
loopbackAddresses.addAddress("::1", "ipv6");

function hostname(req: IncomingMessage): string {
  try {
    const host = req.headers.host;
    if (!host) return "";
    const url = new URL(`http://${host}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return "";
    return url.hostname;
  } catch {
    return "";
  }
}

/** Prefix of the API that other applications call; it has its own optional access key. */
export const GATEWAY_PREFIX = "/api/openai/v1";

export function isGatewayRequest(req: IncomingMessage): boolean {
  const path = (req.url ?? "").split("?")[0];
  return path === GATEWAY_PREFIX || path.startsWith(`${GATEWAY_PREFIX}/`);
}

type GatewayGuard = (req: IncomingMessage) => boolean | undefined;
const gatewayGuard = (): GatewayGuard | undefined =>
  readHotState<GatewayGuard>("projectorGatewayGuard");

/**
 * Origin and Host checks apply to the gateway like to the rest of the API, so browser pages of other
 * sites never reach it. Its owner may authenticate its own requests: `true` admits them
 * without the LAN password, `false` rejects, `undefined` leaves the default rules.
 */
export function registerGatewayGuard(guard: GatewayGuard): void {
  setHotState("projectorGatewayGuard", guard);
}

type OriginCheck = (origin: string) => boolean;
const gatewayOrigins = (): OriginCheck | undefined =>
  readHotState<OriginCheck>("projectorGatewayOrigins");

/** The owner of the gateway lists the foreign origins whose pages may call it. */
export function registerGatewayOrigins(check: OriginCheck): void {
  setHotState("projectorGatewayOrigins", check);
}

/** A foreign page of a whitelisted origin calling the gateway; every other API has no such origins. */
export function isGatewayOriginAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  return !!origin && isGatewayRequest(req) && !!gatewayOrigins()?.(origin);
}

/** The owner of the gateway turned this request away for a missing or wrong key. */
export function gatewayKeyRejected(req: IncomingMessage): boolean {
  return isGatewayRequest(req) && gatewayGuard()?.(req) === false;
}

/** Numeric LAN addresses and localhost cannot be rebound by a third-party DNS owner. */
export function isTrustedHost(req: IncomingMessage): boolean {
  const host = hostname(req);
  return host === "localhost" || !!isIP(host.replace(/^\[|\]$/g, ""));
}

function scheme(req: IncomingMessage): string {
  return "encrypted" in req.socket && req.socket.encrypted ? "https:" : "http:";
}

/** Bearer-пароль из заголовка Authorization; `queryToken` — для WebSocket без заголовков. */
export function lanPassword(req: IncomingMessage, queryToken?: string): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.slice("Bearer ".length);
  return queryToken ?? null;
}

/** Запрос пришёл с loopback-интерфейса этой машины. */
export function isLocalRequest(req: IncomingMessage): boolean {
  if (isHubRequest(req)) return false;
  // Test streams and embedded transports may omit the socket.
  const address = req.socket?.remoteAddress;
  if (!address) return false;
  const family = isIP(address);
  return !!family && loopbackAddresses.check(address, family === 6 ? "ipv6" : "ipv4");
}

/**
 * Общий допуск к API. В local-режиме только loopback; в lan-режиме допускаются
 * сетевые клиенты, а при заданном пароле — только с корректным Bearer-токеном.
 * `requireOrigin` запрещает запросы без совпадающего заголовка Origin.
 */
export function accessAllowed(
  req: IncomingMessage,
  requireOrigin = true,
  queryToken?: string,
): boolean {
  if (isHubRequest(req)) return hubAccessAllowed(req, requireOrigin);
  const host = hostname(req);
  const local = isLocalRequest(req);
  if (!isTrustedHost(req)) return false;
  // Host is a separate DNS rebinding guard, never proof of the client's address.
  if (readNetworkMode() === "local" && (!local || !LOOPBACK.includes(host))) return false;

  const origin = req.headers.origin;
  const opaqueProxy = local && isOpaqueDeviceProxyRead(req.url ?? "", req.method, origin);
  if (
    origin &&
    origin !== `${scheme(req)}//${req.headers.host}` &&
    !opaqueProxy &&
    !isGatewayOriginAllowed(req)
  )
    return false;
  if (!origin && requireOrigin) return false;

  if (isGatewayRequest(req)) {
    const verdict = gatewayGuard()?.(req);
    if (verdict !== undefined) return verdict;
  }

  try {
    if (!local && hasLanPassword()) {
      if (validLanSession(req)) return true;
      const token = lanPassword(req, queryToken);
      if (!token || !verifyLanPassword(token)) return false;
    }
  } catch {
    // A damaged/unreadable credential file must never turn protected LAN into open LAN.
    return false;
  }
  return true;
}
