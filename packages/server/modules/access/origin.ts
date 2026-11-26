import { AsyncLocalStorage } from "node:async_hooks";

const requestOrigin = new AsyncLocalStorage<boolean>();

/** Runs an operation with the known locality of the originating request (loopback vs remote/Hub). */
export function withRequestOrigin<T>(local: boolean, run: () => T): T {
  return requestOrigin.run(local, run);
}

/** Whether the current operation originated from the local machine (including hosted child runners). */
export function isLocalOperation(): boolean {
  return requestOrigin.getStore() ?? process.env.PROJECTOR_REMOTE_OPERATION !== "1";
}
