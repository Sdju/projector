import {
  effectScope,
  inject,
  onBeforeUnmount,
  provide,
  reactive,
  ref,
  watch,
  type EffectScope,
  type InjectionKey,
  type Ref,
} from "vue";
import type { CanvasDocument } from "@ai-projector/core/modules/canvas/index.ts";
import { commandHostKey, type CommandHost, type CommandScope } from "../ui/commands/index.ts";
import { compileScript, scriptHelpers, useWidgetReply } from "../widget-runtime/index.ts";
import { canvasDataRequest } from "./api.ts";
import {
  cloneJson,
  createCanvasCommandBridge,
  sameJsonValue,
  type CanvasChildScopeMeta,
  type CanvasScriptApi,
} from "./script-commands.ts";

export type { CanvasScriptApi } from "./script-commands.ts";

const DATA_KEY = /^[a-zA-Z0-9_.-]{1,80}$/;

/** Extra parameters of every Canvas script, after the widget helpers. */
export const CANVAS_SCRIPT_ARGS = ["usePersist", "canvas"];

/**
 * Scripts run inside `with (scope)`, so a shared name would shadow a parameter of every view
 * script. The document script may not export these.
 */
const RESERVED = new Set([...Object.keys(scriptHelpers), ...CANVAS_SCRIPT_ARGS, "reply", "scope"]);

export type UsePersist = <T = unknown>(key: string, defaultValue?: T | (() => T)) => Ref<T>;

export interface CanvasScope {
  shared: Record<string, unknown>;
  usePersist: UsePersist;
  canvasApi: CanvasScriptApi;
  /** The document script failed. */
  scriptError: Ref<string>;
  /** The last data write failed; local values were returned to the saved ones. */
  saveError: Ref<string>;
  version: Ref<number>;
  registerAction(blockId: string, run: () => Promise<unknown>): () => void;
  registerChildScope(scope: CommandScope, meta?: CanvasChildScopeMeta): () => void;
  flush(keepalive?: boolean): Promise<void>;
  stop(): void;
}

export const canvasScopeKey: InjectionKey<CanvasScope> = Symbol.for("projector:canvas-scope");

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validDataKey(key: string): boolean {
  return DATA_KEY.test(key) && !Object.hasOwn(Object.prototype, key) && key !== "prototype";
}

export interface CreateCanvasScopeOptions {
  doc: Ref<CanvasDocument | undefined>;
  projectId: () => string;
  debounceMs?: number;
  patchData?: typeof canvasDataRequest;
  reply?: (data: unknown, summary?: string) => unknown;
  commandHost?: CommandHost;
  isUserActivated?: () => boolean;
  confirm?: (commandId: string, title: string) => Promise<boolean>;
}

interface PersistedEntry {
  ref: Ref<unknown>;
  fallback: () => unknown;
  scope: EffectScope;
}

type PendingOp = { kind: "set"; value: unknown } | { kind: "remove" };

export function createCanvasScope(options: CreateCanvasScopeOptions): CanvasScope {
  const {
    doc,
    projectId,
    debounceMs = 300,
    patchData = canvasDataRequest,
    commandHost,
    isUserActivated,
    confirm,
  } = options;
  const reply = options.reply ?? (() => {});
  const rootScope = effectScope(true);
  const shared = reactive<Record<string, unknown>>({});
  const scriptError = ref("");
  const saveError = ref("");
  const version = ref(0);
  const actions = new Map<string, () => Promise<unknown>>();
  const persisted = new Map<string, PersistedEntry>();
  let pendingRevision: number | undefined;
  const pending = new Map<string, PendingOp>();
  const inFlight = new Set<string>();
  let syncing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let docScriptScope: EffectScope | undefined;
  let lastDocId: string | undefined;
  /** The last loaded document: changes still belong to it while the next one loads. */
  let loaded: CanvasDocument | undefined;
  let lastScriptCode: string | undefined;

  const commands = createCanvasCommandBridge({
    doc,
    projectId,
    commandHost,
    isUserActivated,
    confirm,
  });

  const canvasApi: CanvasScriptApi = {
    get id() {
      return doc.value?.id ?? "";
    },
    get projectId() {
      return projectId();
    },
    get title() {
      return doc.value?.title ?? "";
    },
    get archived() {
      return Boolean(doc.value?.archived);
    },
    get data() {
      return doc.value?.data ?? {};
    },
    get runs() {
      return Object.freeze({ ...doc.value?.runs });
    },
    async run(blockId: string) {
      const action = actions.get(blockId);
      if (!action) throw new Error(`Действие «${blockId}» не найдено на Canvas`);
      return action();
    },
    exec: (commandId, args) => commands.exec(commandId, args),
  };

  /** Return a key to the saved value unless a local change is still waiting for the server. */
  function resync(key: string, data: Record<string, unknown> | undefined = doc.value?.data) {
    const entry = persisted.get(key);
    if (!entry || pending.has(key) || inFlight.has(key)) return;
    const target = data && Object.hasOwn(data, key) ? cloneJson(data[key]) : entry.fallback();
    if (sameJsonValue(entry.ref.value, target)) return;
    syncing = true;
    try {
      entry.ref.value = target;
    } finally {
      syncing = false;
    }
  }

  function clearTimer() {
    if (!timer) return;
    clearTimeout(timer);
    timer = undefined;
  }

  async function flush(keepalive = false): Promise<void> {
    clearTimer();
    const current = doc.value ?? loaded;
    // Nothing loaded yet: keep the changes, the first document schedules them.
    if (!current || pending.size === 0) return;
    const batch = [...pending.entries()];
    pending.clear();
    if (current.archived) {
      for (const [key] of batch) resync(key);
      return;
    }
    const set: Record<string, unknown> = {};
    const remove: string[] = [];
    for (const [key, op] of batch) {
      inFlight.add(key);
      if (op.kind === "set") set[key] = op.value;
      else remove.push(key);
    }
    const body = {
      baseRevision: pendingRevision ?? current.revision,
      ...(Object.keys(set).length ? { set } : {}),
      ...(remove.length ? { remove } : {}),
    };
    let saved: CanvasDocument | undefined;
    try {
      saved = await patchData(
        projectId(),
        current.id,
        body,
        keepalive ? { keepalive: true } : undefined,
      );
      saveError.value = "";
    } catch (error) {
      saveError.value = "Не удалось сохранить данные Canvas: " + message(error);
    } finally {
      for (const [key] of batch) inFlight.delete(key);
      // Converge on the server state: the saved value, a newer external update, or a revert.
      const latest = doc.value;
      if (latest?.id === current.id) {
        const data =
          saved?.id === latest.id && saved.revision > latest.revision
            ? (saved.data ?? {})
            : (latest.data ?? {});
        for (const [key] of batch) resync(key, data);
      }
      if (pending.size > 0 && !keepalive) scheduleFlush();
    }
  }

  function scheduleFlush() {
    clearTimer();
    timer = setTimeout(() => {
      void flush();
    }, debounceMs);
  }

  const usePersist: UsePersist = <T = unknown>(key: string, defaultValue?: T | (() => T)) => {
    if (typeof key !== "string" || !validDataKey(key)) {
      throw new Error(`Недопустимый ключ usePersist: «${String(key)}»`);
    }
    const existing = persisted.get(key);
    if (existing) return existing.ref as Ref<T>;
    const fallback = () =>
      cloneJson(typeof defaultValue === "function" ? (defaultValue as () => T)() : defaultValue);
    const data = doc.value?.data;
    const initial = data && Object.hasOwn(data, key) ? cloneJson(data[key]) : fallback();
    const state = ref<unknown>(initial);
    const scope = effectScope(true);
    const owner = doc.value?.id;
    persisted.set(key, { ref: state, fallback, scope });
    scope.run(() => {
      watch(
        state,
        (next) => {
          if (syncing) return;
          // Another document is open already; this key belonged to the previous one.
          if (owner !== undefined && doc.value?.id !== owner) return;
          // An archived document is read-only: show the saved value again.
          if (doc.value?.archived) {
            queueMicrotask(() => resync(key));
            return;
          }
          try {
            if (!pending.size) pendingRevision = doc.value?.revision;
            pending.set(
              key,
              next === undefined ? { kind: "remove" } : { kind: "set", value: cloneJson(next) },
            );
            scheduleFlush();
          } catch (error) {
            saveError.value =
              error instanceof Error ? error.message : "Значение usePersist должно быть JSON";
          }
        },
        { deep: true, flush: "sync" },
      );
    });
    return state as Ref<T>;
  };

  function runDocScript(source: string | undefined) {
    docScriptScope?.stop();
    docScriptScope = undefined;
    for (const key of Object.keys(shared)) delete shared[key];
    scriptError.value = "";
    if (!source?.trim()) {
      version.value++;
      return;
    }
    docScriptScope = effectScope(true);
    try {
      const fn = compileScript(source, CANVAS_SCRIPT_ARGS);
      const returned = docScriptScope.run(() =>
        fn(...Object.values(scriptHelpers), usePersist, canvasApi, reply, shared),
      );
      if (returned && typeof returned === "object") {
        const reserved = Object.keys(returned).filter((key) => RESERVED.has(key));
        for (const [key, value] of Object.entries(returned))
          if (!RESERVED.has(key)) shared[key] = value;
        if (reserved.length)
          scriptError.value = "Зарезервированные имена в script Canvas: " + reserved.join(", ");
      }
    } catch (error) {
      scriptError.value = message(error);
    }
    version.value++;
  }

  function forgetDocument() {
    clearTimer();
    pending.clear();
    inFlight.clear();
    for (const entry of persisted.values()) entry.scope.stop();
    persisted.clear();
    lastScriptCode = undefined;
    saveError.value = "";
  }

  rootScope.run(() => {
    watch(
      doc,
      (next) => {
        if (!next) {
          if (pending.size > 0) void flush();
          return;
        }
        if (lastDocId !== undefined && lastDocId !== next.id) forgetDocument();
        lastDocId = next.id;
        if (pending.size && pendingRevision === undefined) pendingRevision = next.revision;
        loaded = next;
        for (const key of persisted.keys()) resync(key);
        const scriptCode = next.script ?? "";
        if (scriptCode !== lastScriptCode) {
          lastScriptCode = scriptCode;
          runDocScript(next.script);
        }
        // Changes made before the document loaded.
        if (pending.size > 0 && !timer) scheduleFlush();
      },
      // Synchronous: a switched document must never receive the previous document's keys.
      { immediate: true, flush: "sync" },
    );
  });

  function stop() {
    if (pending.size > 0) void flush(true);
    clearTimer();
    docScriptScope?.stop();
    for (const entry of persisted.values()) entry.scope.stop();
    rootScope.stop();
  }

  return {
    shared,
    usePersist,
    canvasApi,
    scriptError,
    saveError,
    version,
    registerAction(blockId, run) {
      actions.set(blockId, run);
      return () => {
        if (actions.get(blockId) === run) actions.delete(blockId);
      };
    },
    registerChildScope: (child, meta) => commands.registerChildScope(child, meta),
    flush,
    stop,
  };
}

export function useCanvasScope(
  doc: Ref<CanvasDocument | undefined>,
  projectId: () => string,
): CanvasScope {
  const reply = useWidgetReply();
  const commandHost = inject(commandHostKey, undefined);
  const scope = createCanvasScope({ doc, projectId, reply, commandHost });
  provide(canvasScopeKey, scope);
  // Closing or reloading the page does not unmount components: send what is waiting now.
  const leave = () => void scope.flush(true);
  const hidden = () => {
    if (document.visibilityState === "hidden") leave();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
  }
  onBeforeUnmount(() => {
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    }
    scope.stop();
  });
  return scope;
}
