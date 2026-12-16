/**
 * Process-local state that must survive Vite HMR module reloads. Every slot lives on `globalThis`
 * under its Projector-prefixed key, but modules read and write it only through this module so the
 * process keeps one inventory of hot state and tests can reset it cleanly.
 */
const REGISTRY_KEY = Symbol.for("projector.hotStateRegistry");

function host(): Record<string, unknown> {
  return globalThis as unknown as Record<string, unknown>;
}

function registry(): Set<string> {
  const values = globalThis as unknown as Record<PropertyKey, unknown>;
  const current = values[REGISTRY_KEY];
  if (current instanceof Set) return current as Set<string>;
  const next = new Set<string>();
  values[REGISTRY_KEY] = next;
  return next;
}

/** Returns the slot value, initializing it once per server process. */
export function hotState<T>(key: string, init: () => T): T {
  const current = host()[key];
  if (current !== undefined) {
    registry().add(key);
    return current as T;
  }
  return setHotState(key, init());
}

/**
 * Replaces a slot, for scalar state machines that cannot mutate an object in place. Passing
 * `undefined` removes the slot and drops it from the inventory.
 */
export function setHotState<T>(key: string, value: T): T {
  if (value === undefined) {
    resetHotState(key);
    return value;
  }
  registry().add(key);
  host()[key] = value;
  return value;
}

/** Reads a slot without initializing it. */
export function readHotState<T>(key: string): T | undefined {
  return host()[key] as T | undefined;
}

/** Every hot-state slot currently owned by the server process. */
export function hotStateKeys(): string[] {
  return [...registry()].sort();
}

/**
 * Deletes every slot, or only the named ones; the next `hotState` call initializes it again.
 * Modules that cache `const state = hotState(...)` at load time keep their reference until reloaded
 * or until they read lazily through `hotState` / `readHotState`.
 */
export function resetHotState(...slots: string[]): void {
  const values = host();
  const registered = registry();
  const targets = slots.length ? slots : [...registered];
  for (const key of targets) {
    delete values[key];
    if (slots.length) registered.delete(key);
  }
  if (!slots.length) registered.clear();
}
