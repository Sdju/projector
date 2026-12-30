import type { ServerResponse } from "node:http";
import { addRoute, createRouter, findRoute } from "rou3";
import { createResponseAbort } from "./implementation.ts";
import type { RouteContext, RouteDefinition, RouteHandler } from "./types.ts";

export interface RouteDispatcher {
  (context: Omit<RouteContext, "params" | "signal">): Promise<boolean>;
  /** Methods of a known path, for a `405` with `Allow`; `undefined` when the path is unknown. */
  allowed(path: string): string[] | undefined;
}

/** Aborted when the client disconnects before the response ends; created on first access. */
function lazySignal(res: ServerResponse): () => AbortSignal {
  let abort: ReturnType<typeof createResponseAbort> | undefined;
  return () => {
    abort ??= createResponseAbort(res);
    return abort.signal;
  };
}

/** Built per HTTP generation; never owns sockets, subscriptions, or agent processes. */
export function createRouteDispatcher(definitions: readonly RouteDefinition[]): RouteDispatcher {
  const router = createRouter<RouteHandler>();
  const paths = createRouter<Set<string>>();
  const methodsByPattern = new Map<string, Set<string>>();
  for (const route of definitions) {
    const list = typeof route.method === "string" ? [route.method] : route.method;
    for (const method of list) addRoute(router, method, route.path, route.handler);
    let methods = methodsByPattern.get(route.path);
    if (!methods) {
      methods = new Set();
      methodsByPattern.set(route.path, methods);
      addRoute(paths, "", route.path, methods);
    }
    for (const method of list) if (method) methods.add(method);
  }
  const dispatch = async (context: Omit<RouteContext, "params" | "signal">): Promise<boolean> => {
    const route = findRoute(router, context.method, context.path);
    if (!route) return false;
    const signal = lazySignal(context.res);
    await route.data({
      ...context,
      params: route.params ?? {},
      get signal() {
        return signal();
      },
    });
    return true;
  };
  dispatch.allowed = (path: string) => {
    const methods = findRoute(paths, "", path)?.data;
    return methods?.size ? [...methods] : undefined;
  };
  return dispatch;
}
