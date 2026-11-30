export interface ServerPluginScope {
  readonly signal: AbortSignal;
  readonly disposed: boolean;
  add(dispose: () => void): void;
  dispose(): void;
}

const host = globalThis as typeof globalThis & {
  projectorServerPluginScopes?: Map<string, ServerPluginScope>;
};

function scopes(): Map<string, ServerPluginScope> {
  return (host.projectorServerPluginScopes ??= new Map());
}

/** Creates a LIFO teardown scope with an AbortSignal; any error in one disposer never skips others. */
export function createServerScope(label = "plugin"): ServerPluginScope {
  const controller = new AbortController();
  const disposers: (() => void)[] = [];
  let disposed = false;

  const run = (dispose: () => void) => {
    try {
      dispose();
    } catch (error) {
      console.warn(`Плагины: ${label}: ошибка очистки ресурса:`, error);
    }
  };

  return {
    get signal() {
      return controller.signal;
    },
    get disposed() {
      return disposed;
    },
    add(dispose) {
      if (typeof dispose !== "function") throw new Error("onDispose ожидает функцию");
      if (disposed) {
        run(dispose);
        return;
      }
      disposers.push(dispose);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      for (let index = disposers.length - 1; index >= 0; index--) run(disposers[index]!);
      disposers.length = 0;
    },
  };
}

/** Disposes the active server scope for a plugin, releasing balances and `onDispose` hooks. */
export function disposePluginScope(plugin: string): void {
  const existing = scopes().get(plugin);
  if (!existing) return;
  scopes().delete(plugin);
  existing.dispose();
}

/** Replaces the active server scope for a plugin; previous resources are torn down first. */
export function replacePluginScope(plugin: string): ServerPluginScope {
  disposePluginScope(plugin);
  const scope = createServerScope(plugin);
  scopes().set(plugin, scope);
  return scope;
}
