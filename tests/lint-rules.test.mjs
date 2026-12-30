import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
// The same Oxlint Vite+ bundles, so the test and `vp lint` never disagree on the plugin contract.
const vitePlusRequire = createRequire(import.meta.resolve("vite-plus/package.json"));
const oxlintBin = join(dirname(vitePlusRequire.resolve("oxlint/package.json")), "bin", "oxlint");
const plugin = fileURLToPath(new URL("../scripts/lint/projector-plugin.mjs", import.meta.url));
const RULE = "projector(no-direct-icon-import)";
const HOT_STATE_RULE = "projector(no-server-global-this)";
const API_ROUTE_RULE = "projector(no-legacy-api-route)";
const STYLE_SRC_RULE = "projector(no-vue-style-src)";

/** Lints a temporary tree with only the project plugin enabled, like the architecture runner. */
function lint(files, rule = RULE) {
  const directory = mkdtempSync(join(tmpdir(), "projector-lint-"));
  try {
    for (const [path, source] of Object.entries(files)) {
      const file = join(directory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    const config = join(directory, "oxlint.json");
    writeFileSync(
      config,
      JSON.stringify({
        categories: { correctness: "off" },
        jsPlugins: [{ name: "projector", specifier: plugin }],
        rules: {
          "projector/no-direct-icon-import": "error",
          "projector/no-server-global-this": "error",
          "projector/no-legacy-api-route": "error",
          "projector/no-vue-style-src": "error",
        },
      }),
    );
    const result = spawnSync(
      process.execPath,
      [oxlintBin, "--threads=1", "-c", config, "-f", "json", directory],
      { cwd: projectRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    const stdout = result.stdout.trim();
    if (!stdout) throw new Error(`oxlint failed: ${result.stderr || result.status}`);
    return JSON.parse(stdout).diagnostics.filter((item) => item.code === rule);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("direct icon imports, re-exports and lazy imports are reported", () => {
  const diagnostics = lint({
    "packages/client/modules/example/ui/Widget.ts": [
      'import IconX from "~icons/lucide/x";',
      'export { default as IconY } from "~icons/lucide/y";',
      'export const lazy = () => import("~icons/lucide/z");',
      "export const icon = IconX;",
    ].join("\n"),
  });
  expect(diagnostics).toHaveLength(3);
  for (const item of diagnostics) expect(item.message).toContain("ProjectorIcon");
});

test("a Vue script block is checked like a module", () => {
  const diagnostics = lint({
    "packages/client/modules/example/ui/Widget.vue": [
      '<script setup lang="ts">',
      'import IconX from "~icons/lucide/x";',
      "</script>",
      "<template><IconX /></template>",
    ].join("\n"),
  });
  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0].filename).toMatch(/Widget\.vue$/);
  expect(diagnostics[0].message).toContain("~icons/lucide/x");
});

test("the registry itself and unrelated imports stay clean", () => {
  const diagnostics = lint({
    "packages/client/modules/ui/icons/sets.ts": [
      'import IconX from "~icons/lucide/x";',
      "export const icons = { x: IconX };",
    ].join("\n"),
    "packages/client/modules/example/ui/Clean.vue": [
      '<script setup lang="ts">',
      'import { ProjectorIcon } from "../../../modules/ui/icons/index.ts";',
      "</script>",
      '<template><ProjectorIcon name="x" /></template>',
    ].join("\n"),
  });
  expect(diagnostics).toEqual([]);
});

test("direct globalThis in server modules is reported outside hot-state and tests", () => {
  const diagnostics = lint(
    {
      "packages/server/modules/example/state.ts": [
        "const host = globalThis as typeof globalThis & { projectorExample?: number };",
        "export const value = (host.projectorExample ??= 1);",
      ].join("\n"),
      "packages/server/modules/hot-state/hot-state.ts": "export const g = globalThis;",
      "packages/server/tests/example.test.mjs": "export const f = globalThis.fetch;",
      "packages/client/modules/example/browser.ts": "export const loc = globalThis.location;",
    },
    HOT_STATE_RULE,
  );
  expect(diagnostics).toHaveLength(2);
  for (const item of diagnostics) {
    expect(item.filename).toMatch(/packages\/server\/modules\/example\/state\.ts$/);
    expect(item.message).toContain("hot-state");
  }
});

test("manual access checks are rejected only in built-in API routes", () => {
  const diagnostics = lint(
    {
      "packages/server/routes/api/example.ts": [
        'import { accessAllowed } from "../../modules/access/index.ts";',
        "export const handler = ({ req }) => accessAllowed(req, true);",
      ].join("\n"),
      "packages/server/modules/access/example.ts":
        'import { accessAllowed } from "./index.ts"; export const allowed = accessAllowed;',
      "packages/server/routes/api/local.ts":
        'import { isLocalRequest } from "../../modules/access/index.ts"; export const local = isLocalRequest;',
    },
    API_ROUTE_RULE,
  );
  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0].filename).toMatch(/packages\/server\/routes\/api\/example\.ts$/);
  expect(diagnostics[0].message).toContain("defineRoute");
});

test("Vue style blocks with src are reported, inline styles stay clean", () => {
  const reported = lint(
    {
      "packages/client/modules/example/ui/External.vue": [
        "<script setup>",
        "const external = true;",
        "</script>",
        '<template><div class="card" /></template>',
        '<style scoped src="./external.css"></style>',
      ].join("\n"),
      "packages/client/modules/example/ui/TwoSources.vue": [
        "<script setup>",
        "const sources = true;",
        "</script>",
        "<template><div /></template>",
        '<style src="./a.css"></style>',
        '<style module src="./b.css"></style>',
      ].join("\n"),
      "packages/client/modules/example/ui/Inline.vue": [
        "<script setup>",
        "const inline = true;",
        "</script>",
        "<template><div /></template>",
        "<style scoped>.card { color: red; }</style>",
        '<!-- <style src="./commented.css"></style> -->',
      ].join("\n"),
      "packages/client/modules/example/ui/external.css": ".card { color: red; }",
    },
    STYLE_SRC_RULE,
  );
  expect(reported).toHaveLength(3);
  expect(reported).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        filename: expect.stringMatching(/External\.vue$/),
        message: expect.stringContaining("./external.css"),
      }),
      ...["./a.css", "./b.css"].map((src) =>
        expect.objectContaining({
          filename: expect.stringMatching(/TwoSources\.vue$/),
          message: expect.stringContaining(src),
        }),
      ),
    ]),
  );
});
