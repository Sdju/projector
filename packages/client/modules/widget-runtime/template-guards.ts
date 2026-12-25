import { tokenizer } from "acorn";
import { ElementTypes, NodeTypes, type RootNode, type TemplateChildNode } from "@vue/compiler-dom";
export { compile, parse } from "@vue/compiler-dom";

const BLOCKED_TAGS = new Set(
  "script style iframe frame frameset object embed applet base meta link portal foreignobject animate set component teleport".split(
    " ",
  ),
);

const BLOCKED_ATTRS = new Set(["srcdoc", "action", "formaction", "is", "innerhtml", "outerhtml"]);

const URL_ATTRS = new Set(["href", "src", "xlink:href", "xlinkhref", "poster"]);

const BLOCKED_IDENTIFIERS = new Set(
  [
    // Prototype and constructor escapes
    "constructor __proto__ prototype __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__",
    // Global objects and dangerous browser/runtime APIs
    "window globalThis document fetch XMLHttpRequest WebSocket EventSource Function eval import importScripts localStorage sessionStorage indexedDB cookieStore navigator Proxy Reflect Worker SharedWorker ServiceWorker BroadcastChannel RTCPeerConnection setTimeout setInterval queueMicrotask requestAnimationFrame postMessage process require arguments",
    // Vue compiler/runtime internals
    "_ctx _cache _Vue $parent $root $el $refs $attrs $emit $options $watch $forceUpdate $nextTick",
  ]
    .join(" ")
    .split(" "),
);

const BLOCKED_STRING_KEYS = new Set(
  "constructor __proto__ prototype __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__ innerHTML outerHTML".split(
    " ",
  ),
);

/** Checks whether a URL string uses a dangerous executable scheme. */
export function isUnsafeUrl(value: string): boolean {
  let normalized = "";
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 0x20) normalized += value[i];
  }
  normalized = normalized.toLowerCase();
  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html") ||
    normalized.startsWith("data:image/svg+xml") ||
    normalized.startsWith("data:application/xhtml+xml")
  );
}

// Only flag direct references and literal property names. This is a lint check, not JS isolation.
function checkExpression(expression: string): void {
  let previous = "";
  let beforePrevious = "";
  for (const item of tokenizer(expression, { ecmaVersion: "latest" })) {
    const token = item.type.label;
    const value = "value" in item && typeof item.value === "string" ? item.value : "";
    const member = previous === "." || previous === "?.";
    if (
      (token === "name" || token === "import") &&
      (member ? BLOCKED_STRING_KEYS : BLOCKED_IDENTIFIERS).has(value)
    ) {
      throw new Error(`Disallowed identifier in template expression: ${value}`);
    }
    if (
      ((previous === "[" && token === "string") ||
        (beforePrevious === "[" && previous === "`" && token === "template")) &&
      BLOCKED_STRING_KEYS.has(value)
    ) {
      throw new Error(`Disallowed property access in template expression: ${value}`);
    }
    beforePrevious = previous;
    previous = token;
  }
}

// Components can forward attributes to their root element, but also have props like "online".
function isHandler(name: string, element: boolean): boolean {
  return (
    /^on[a-z]/.test(name) &&
    (element ||
      (typeof HTMLElement !== "undefined" && name in HTMLElement.prototype) ||
      /^on(click|error|load|focus|blur|input|change|submit)$/.test(name))
  );
}

/** Walks a raw `@vue/compiler-dom` AST and throws on disallowed tags, attributes, or expressions. */
export function validateTemplateAst(ast: RootNode): void {
  const { ELEMENT, INTERPOLATION, ATTRIBUTE, DIRECTIVE } = NodeTypes;

  const walk = (node: RootNode | TemplateChildNode): void => {
    if (node.type === ELEMENT) {
      const tag = node.tag.toLowerCase();
      const element = node.tagType === ElementTypes.ELEMENT;
      if (BLOCKED_TAGS.has(tag)) {
        throw new Error(`Disallowed HTML tag in widget template: <${node.tag}>`);
      }
      for (const prop of node.props) {
        if (prop.type === ATTRIBUTE) {
          const lower = prop.name.toLowerCase();
          if (BLOCKED_ATTRS.has(lower) || isHandler(lower, element)) {
            throw new Error(`Disallowed attribute in widget template: ${prop.name}`);
          }
          const value = prop.value?.content;
          if (value && URL_ATTRS.has(lower) && isUnsafeUrl(value)) {
            throw new Error(`Disallowed URL in attribute ${prop.name}`);
          }
        } else if (prop.type === DIRECTIVE) {
          const dirName = prop.name.toLowerCase();
          if (dirName === "html") {
            throw new Error(`Disallowed directive in widget template: v-${prop.name}`);
          }
          if (prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION) {
            if (prop.arg.isStatic) {
              const argLower = (prop.arg.content ?? "").toLowerCase();
              if (
                dirName === "bind" &&
                (BLOCKED_ATTRS.has(argLower) || isHandler(argLower, element))
              ) {
                throw new Error(
                  `Disallowed bound attribute in widget template: :${prop.arg.content}`,
                );
              }
            } else if (prop.arg.content) {
              checkExpression(prop.arg.content);
            }
          }
          if (prop.exp?.type === NodeTypes.SIMPLE_EXPRESSION) {
            checkExpression(prop.exp.content);
          }
        }
      }
    } else if (node.type === INTERPOLATION) {
      if (node.content.type === NodeTypes.SIMPLE_EXPRESSION) checkExpression(node.content.content);
    }
    if (node.type === NodeTypes.ROOT || node.type === ELEMENT) {
      for (const child of node.children) walk(child);
    }
  };
  walk(ast);
}

/** Runtime guard on vnode creation (defense in depth for dynamic v-bind / computed URLs). */
export function guardVNode(type: unknown, props: Record<string, unknown> | null | undefined): void {
  const isElement = typeof type === "string";
  if (isElement && BLOCKED_TAGS.has(type.toLowerCase())) {
    throw new Error(`Disallowed HTML tag in widget template: <${type}>`);
  }
  if (!props || typeof props !== "object") return;
  for (const [key, value] of Object.entries(props)) {
    const lower = key.replace(/^[.^]/, "").toLowerCase();
    if (BLOCKED_ATTRS.has(lower)) {
      throw new Error(`Disallowed attribute in widget template: ${key}`);
    }
    if (typeof value === "string" && isHandler(lower, isElement)) {
      throw new Error(`Disallowed inline event handler in widget template: ${key}`);
    }
    if (URL_ATTRS.has(lower) && typeof value === "string" && isUnsafeUrl(value)) {
      throw new Error(`Disallowed URL in attribute ${key}`);
    }
  }
}
