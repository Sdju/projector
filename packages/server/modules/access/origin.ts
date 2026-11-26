import { AsyncLocalStorage } from "node:async_hooks";

export type RequestOrigin = "local" | "lan" | "hub" | "unknown";

const requestOrigin = new AsyncLocalStorage<RequestOrigin>();

export function isRequestOrigin(value: unknown): value is RequestOrigin {
  return value === "local" || value === "lan" || value === "hub" || value === "unknown";
}

export function withRequestOrigin<T>(origin: RequestOrigin, run: () => T): T {
  return requestOrigin.run(origin, run);
}

/** Hosted runners inherit the origin verified by the server. */
export function getRequestOrigin(): RequestOrigin {
  const origin = requestOrigin.getStore() ?? process.env.PROJECTOR_REQUEST_ORIGIN;
  if (origin !== undefined) return isRequestOrigin(origin) ? origin : "unknown";
  return process.env.PROJECTOR_REMOTE_OPERATION === "1" ? "unknown" : "local";
}
