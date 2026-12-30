import { readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseVueSfc } from "vue/compiler-sfc";

/**
 * Project rules that are not FEOD structure and therefore live beside the lint config,
 * not in the architecture plugin: the same file is loaded by `vp lint`/`vp check` and by
 * `scripts/check-feod.mjs`, which runs the rules in the build and test gate.
 */

const ICON_PREFIX = "~icons/";

/** The only file allowed to import icon sets directly; the registry exports names from it. */
const ICON_REGISTRY = "packages/client/modules/ui/icons/sets.ts";

const pathOf = (context) => {
  const filename =
    typeof context.filename === "string" ? context.filename : context.getFilename?.();
  return typeof filename === "string" ? filename.replace(/\\/g, "/") : "";
};

const isIconImport = (value) => typeof value === "string" && value.startsWith(ICON_PREFIX);

const noDirectIconImport = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Icons come from the shared registry: import them by name through <ProjectorIcon>, never from ~icons directly",
    },
    schema: [],
    messages: {
      direct:
        "'{{source}}' bypasses the icon service. Add the icon to packages/client/modules/ui/icons/sets.ts and render it with <ProjectorIcon name=\"…\" />.",
    },
  },
  create(context) {
    if (pathOf(context).endsWith(ICON_REGISTRY)) return {};

    const report = (node, source) => {
      context.report({ node, messageId: "direct", data: { source } });
    };

    return {
      ImportDeclaration(node) {
        if (isIconImport(node.source?.value)) report(node.source, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (isIconImport(node.source?.value)) report(node.source, node.source.value);
      },
      ExportAllDeclaration(node) {
        if (isIconImport(node.source?.value)) report(node.source, node.source.value);
      },
      ImportExpression(node) {
        if (isIconImport(node.source?.value)) report(node.source, node.source.value);
      },
    };
  },
};

const SERVER_PREFIX = /(?:^|\/)packages\/server\//;
const SERVER_HOT_STATE = /(?:^|\/)packages\/server\/modules\/hot-state\//;
const SERVER_TESTS = /(?:^|\/)packages\/server\/tests\//;

const noServerGlobalThis = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Server HMR state must go through packages/server/modules/hot-state instead of direct globalThis access",
    },
    schema: [],
    messages: {
      direct:
        "Direct 'globalThis' access in packages/server bypasses HMR state tracking. Use hotState, readHotState or setHotState from packages/server/modules/hot-state.",
    },
  },
  create(context) {
    const file = pathOf(context);
    if (!SERVER_PREFIX.test(file) || SERVER_HOT_STATE.test(file) || SERVER_TESTS.test(file)) {
      return {};
    }

    return {
      Identifier(node) {
        if (node.name !== "globalThis") return;
        const parent = node.parent;
        if (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) {
          return;
        }
        if (parent?.type === "Property" && parent.key === node && !parent.computed) {
          return;
        }
        context.report({ node, messageId: "direct" });
      },
    };
  },
};

const SERVER_API_ROUTES = /(?:^|\/)packages\/server\/routes\/api\//;

const noLegacyApiRoute = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Built-in API routes declare access through defineRoute instead of calling accessAllowed in handlers",
    },
    schema: [],
    messages: {
      direct:
        "Manual accessAllowed checks bypass the shared API route contract. Declare access on defineRoute/createRouteBuilder.",
    },
  },
  create(context) {
    if (!SERVER_API_ROUTES.test(pathOf(context))) return {};
    return {
      CallExpression(node) {
        if (node.callee?.type === "Identifier" && node.callee.name === "accessAllowed") {
          context.report({ node, messageId: "direct" });
        }
      },
    };
  },
};

const noVueStyleSrc = {
  meta: {
    type: "problem",
    docs: {
      description:
        'Styles stay inside the Vue SFC: <style src="…"> that extracts CSS into a separate file is forbidden',
    },
    schema: [],
    messages: {
      src: "Vue SFC <style> blocks must not use src ({{source}}). Keep the CSS inside the component's <style> block.",
    },
  },
  create(context) {
    const filename = pathOf(context);
    if (!filename.endsWith(".vue")) return {};
    const file = path.resolve(filename);
    let styles = [];
    try {
      const source = readFileSync(file, "utf8");
      styles = parseVueSfc(source, { filename }).descriptor.styles.filter((style) => style.src);
    } catch {
      return {};
    }
    if (!styles.length) return {};
    return {
      Program(node) {
        for (const style of styles) {
          context.report({
            node,
            messageId: "src",
            data: { source: style.src === true ? "src" : String(style.src) },
          });
        }
      },
    };
  },
};

export default {
  meta: { name: "projector", version: "1.0.0" },
  rules: {
    "no-direct-icon-import": noDirectIconImport,
    "no-server-global-this": noServerGlobalThis,
    "no-legacy-api-route": noLegacyApiRoute,
    "no-vue-style-src": noVueStyleSrc,
  },
};
