import {
  computed,
  defineComponent,
  inject,
  effectScope,
  onBeforeUnmount,
  reactive,
  ref,
  setBlockTracking,
  watch,
  type Component,
  type EffectScope,
  type Ref,
  type VNodeChild,
} from "vue";
import { scriptHelpers, type RenderFn, type ScriptFn } from "./compile.ts";
import { useWidgetReply } from "./bridge.ts";
import { messageScopeKey } from "./scope.ts";

export interface WidgetHostInput {
  components: Record<string, Component>;
  /** Swapped as the message streams; the host and everything it mounted stay. */
  render: Ref<RenderFn | undefined>;
  script: Ref<ScriptFn | undefined>;
  /** The component is finished (and so is its message): an unknown name is an error, not a blank. */
  strict: Ref<boolean>;
  /** The script threw. */
  fail(error: unknown): void;
  /** Names shared between components; defaults to the message scope. */
  shared?: Record<string, unknown>;
  /** Values for the extra parameters the script was compiled with (`compileScript(source, names)`). */
  args?: () => unknown[];
}

// The `in` trap subscribes Vue to keys added after the first render.
function owns(target: Record<string, unknown>, key: string) {
  return key in target && Object.hasOwn(target, key);
}

/** Explicit global allowlist exposed to widget templates (no DOM, network, or code-eval globals). */
const TEMPLATE_GLOBALS: Record<string, unknown> = Object.freeze({
  Math,
  JSON,
  Number,
  String,
  Boolean,
  Array,
  Object,
  Symbol,
  Date,
  RegExp,
  Map,
  Set,
  BigInt,
  Intl,
  parseInt,
  parseFloat,
  isNaN,
  isFinite,
  NaN,
  Infinity,
  undefined,
  encodeURIComponent,
  decodeURIComponent,
  encodeURI,
  decodeURI,
});

const COMPILER_LOCALS = new Set<PropertyKey>(["_Vue", "_ctx", "_cache"]);

const BLOCKED_PROPS = new Set<PropertyKey>([
  "constructor",
  "__proto__",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

/**
 * The one component a widget is mounted as for its whole life. Streaming does not replace it: the
 * script's state is made once, and only the render function changes, so Vue patches the DOM that
 * is there and widget state (typed text, a slider, a chosen tab) survives every chunk.
 */
export function createWidgetHost(input: WidgetHostInput): Component {
  return defineComponent({
    name: "AgentWidgetBody",
    components: input.components,
    setup() {
      const sendReply = useWidgetReply();
      const message = inject(messageScopeKey, null);
      // The component's own names (its script, `reply`) and, behind them, the message's shared ones.
      const state = reactive<Record<string, unknown>>({ reply: sendReply });
      const shared = input.shared ?? message?.shared ?? {};
      const scope = new Proxy({} as Record<PropertyKey, unknown>, {
        has: (_, key) =>
          typeof key === "string" &&
          !BLOCKED_PROPS.has(key) &&
          (owns(state, key) || owns(shared, key)),
        get: (_, key) => {
          if (typeof key !== "string" || BLOCKED_PROPS.has(key)) return undefined;
          if (owns(state, key)) return state[key];
          if (owns(shared, key)) return shared[key];
          return undefined;
        },
        set: (_, key, value) => {
          if (typeof key !== "string" || BLOCKED_PROPS.has(key)) return true;
          const target = Object.hasOwn(state, key) || !Object.hasOwn(shared, key) ? state : shared;
          target[key] = value;
          return true;
        },
      });
      const strict = computed(() => input.strict.value && (message?.done.value ?? true));
      const version = ref(0);
      let scriptScope: EffectScope | undefined;
      let lastGood: VNodeChild | undefined;
      watch(
        input.script,
        (script) => {
          scriptScope?.stop();
          scriptScope = effectScope(true);
          for (const key of Object.keys(state)) if (key !== "reply") delete state[key];
          try {
            if (script)
              Object.assign(
                state,
                scriptScope.run(() =>
                  script(
                    ...Object.values(scriptHelpers),
                    ...(input.args?.() ?? []),
                    sendReply,
                    scope,
                  ),
                ),
              );
          } catch (error) {
            input.fail(error);
          }
          version.value++;
        },
        { immediate: true },
      );
      onBeforeUnmount(() => scriptScope?.stop());

      // Keep unknown names inside Vue's with(_ctx), including during streaming.
      const context = new Proxy(scope, {
        has: (_, key) => typeof key === "string" && !COMPILER_LOCALS.has(key),
        get: (target, key) => {
          if (typeof key !== "string" || BLOCKED_PROPS.has(key)) return undefined;
          if (key in target) return target[key];
          if (Object.hasOwn(TEMPLATE_GLOBALS, key)) return TEMPLATE_GLOBALS[key];
          if (strict.value) throw new ReferenceError(`${key} is not defined`);
          return undefined;
        },
      });
      const cache: unknown[] = [];
      return (): VNodeChild => {
        void version.value;
        const render = input.render.value;
        if (!render) return null;
        // Compiled blocks list their dynamic children, and Vue trusts that list when it patches. It
        // is the list of the previous template, so build the tree without blocks and Vue diffs it all.
        setBlockTracking(-1);
        try {
          if (strict.value) return render(context, cache);
          return (lastGood = render(context, cache));
        } catch (error) {
          // Half a message that still cannot render keeps what the last good render showed.
          if (strict.value) throw error;
          return lastGood ?? null;
        } finally {
          setBlockTracking(1);
        }
      };
    },
  });
}
