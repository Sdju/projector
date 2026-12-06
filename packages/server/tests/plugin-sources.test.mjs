import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vite-plus/test";
import { dataDir } from "../../core/modules/app-paths/index.ts";
import { parsePluginGitSource } from "../modules/plugins/source.ts";
import { searchGitHubPlugins } from "../modules/plugins/github-catalog.ts";
import {
  installPluginFromSource,
  packagesDirectory,
  previewPluginFromSource,
  searchPlugins,
} from "../modules/plugins/index.ts";

const execute = promisify(execFile);

test("builds a downloaded npm package and records its origin", async () => {
  const root = await mkdtemp(join(tmpdir(), "projector-npm-source-test-"));
  const source = join(root, "source");
  const archives = join(root, "archives");
  await mkdir(source, { recursive: true });
  await mkdir(archives, { recursive: true });
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name: "@projector-tests/network-theme",
      version: "1.2.3",
      keywords: ["projector-plugin"],
      projector: {
        apiVersion: 1,
        build: "node build.mjs",
        browser: "dist/browser.mjs",
        contributes: {
          themes: [{ id: "paper", title: "Paper", mode: "light", tokens: "theme.json" }],
          panels: [{ id: "network", title: "Network", placement: "aside" }],
        },
      },
    }),
  );
  await writeFile(
    join(source, "build.mjs"),
    "import { mkdirSync, writeFileSync } from 'node:fs'; mkdirSync('dist'); writeFileSync('dist/browser.mjs', 'export default { apiVersion: 1, activate() {} };');",
  );
  await writeFile(join(source, "README.md"), "# Network Theme\n\nPreview README for tests.\n");
  await writeFile(
    join(source, "theme.json"),
    await readFile(new URL("fixtures/theme-plugin/themes/paper.json", import.meta.url), "utf8"),
  );
  await execute("npm", ["pack", source, "--ignore-scripts", "--pack-destination", archives], {
    cwd: archives,
  });
  const archive = await readFile(join(archives, "projector-tests-network-theme-1.2.3.tgz"));
  const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
  let tarballRequests = 0;
  const server = createServer((req, res) => {
    if (req.url === "/projector-tests-network-theme-1.2.3.tgz") {
      tarballRequests += 1;
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(archive);
      return;
    }
    if (req.url && decodeURIComponent(req.url) === "/@projector-tests/network-theme") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          name: "@projector-tests/network-theme",
          "dist-tags": { latest: "1.2.3" },
          versions: {
            "1.2.3": {
              name: "@projector-tests/network-theme",
              version: "1.2.3",
              dist: {
                tarball: `http://127.0.0.1:${server.address().port}/projector-tests-network-theme-1.2.3.tgz`,
                integrity,
              },
            },
          },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previousRegistry = process.env.NPM_CONFIG_REGISTRY;
  process.env.NPM_CONFIG_REGISTRY = `http://127.0.0.1:${server.address().port}`;
  onTestFinished(async () => {
    if (previousRegistry === undefined) delete process.env.NPM_CONFIG_REGISTRY;
    else process.env.NPM_CONFIG_REGISTRY = previousRegistry;
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
    await rm(packagesDirectory(), { recursive: true, force: true });
    await rm(join(dataDir(), "plugins.json"), { force: true });
  });

  const preview = await previewPluginFromSource("@projector-tests/network-theme@1.2.3");
  expect(preview.manifest.name).toBe("@projector-tests/network-theme");
  expect(preview.manifest.projector.contributes.panels?.[0]?.title).toBe("Network");
  expect(preview.readme).toContain("Preview README for tests.");
  expect(preview.themes).toHaveLength(1);
  expect(preview.origin).toEqual({
    kind: "npm",
    spec: "@projector-tests/network-theme@1.2.3",
    integrity,
  });
  const cachedPreview = await previewPluginFromSource("@projector-tests/network-theme@1.2.3");
  expect(cachedPreview).toEqual(preview);
  expect(tarballRequests).toBe(1);

  const catalog = await installPluginFromSource("@projector-tests/network-theme@^1.0.0", {
    build: true,
  });
  const plugin = catalog.plugins.find((item) => item.id === "@projector-tests/network-theme");
  expect(plugin?.enabled).toBe(true);
  expect(plugin?.trusted).toBe(true);
  expect(plugin?.browser?.entry).toBe("dist/browser.mjs");
  expect(plugin?.origin).toEqual({
    kind: "npm",
    spec: "@projector-tests/network-theme@^1.0.0",
    integrity,
  });
  const state = JSON.parse(await readFile(join(dataDir(), "plugins.json"), "utf8"));
  expect(state.plugins["@projector-tests/network-theme"].source).toBeUndefined();
});

test("validates manifest before running build scripts on downloaded packages", async () => {
  const root = await mkdtemp(join(tmpdir(), "projector-npm-invalid-build-test-"));
  const source = join(root, "source");
  const archives = join(root, "archives");
  const marker = join(root, "should-not-exist");
  await mkdir(source, { recursive: true });
  await mkdir(archives, { recursive: true });
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name: "@projector-tests/bad-dev-deps",
      version: "1.0.0",
      devDependencies: { evil: "file:../outside" },
      projector: {
        apiVersion: 1,
        build: `node -e "require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')"`,
        contributes: {
          themes: [{ id: "paper", title: "Paper", mode: "light", tokens: "theme.json" }],
        },
      },
    }),
  );
  await writeFile(
    join(source, "theme.json"),
    await readFile(new URL("fixtures/theme-plugin/themes/paper.json", import.meta.url), "utf8"),
  );
  await execute("npm", ["pack", source, "--ignore-scripts", "--pack-destination", archives], {
    cwd: archives,
  });
  const archive = await readFile(join(archives, "projector-tests-bad-dev-deps-1.0.0.tgz"));
  const server = createServer((req, res) => {
    if (req.url === "/projector-tests-bad-dev-deps-1.0.0.tgz") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(archive);
      return;
    }
    if (req.url && decodeURIComponent(req.url) === "/@projector-tests/bad-dev-deps") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          name: "@projector-tests/bad-dev-deps",
          "dist-tags": { latest: "1.0.0" },
          versions: {
            "1.0.0": {
              name: "@projector-tests/bad-dev-deps",
              version: "1.0.0",
              dist: {
                tarball: `http://127.0.0.1:${server.address().port}/projector-tests-bad-dev-deps-1.0.0.tgz`,
              },
            },
          },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previousRegistry = process.env.NPM_CONFIG_REGISTRY;
  process.env.NPM_CONFIG_REGISTRY = `http://127.0.0.1:${server.address().port}`;
  onTestFinished(async () => {
    if (previousRegistry === undefined) delete process.env.NPM_CONFIG_REGISTRY;
    else process.env.NPM_CONFIG_REGISTRY = previousRegistry;
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });

  await expect(
    installPluginFromSource("@projector-tests/bad-dev-deps@1.0.0", { build: true }),
  ).rejects.toThrow("недопустимый протокол");
  await expect(readFile(marker, "utf8")).rejects.toThrow();
});

test("rejects local paths, flags and credentials instead of treating them as remote sources", async () => {
  await expect(installPluginFromSource("./plugin")).rejects.toThrow("Некорректное имя");
  await expect(installPluginFromSource("--offline")).rejects.toThrow("Некорректное имя");
  await expect(installPluginFromSource("https://token@github.com/owner/repo")).rejects.toThrow(
    "учётные данные",
  );
});

test("searches official scope and keyword-opted community packages when the static catalog is unavailable", async () => {
  const themeBase64 = Buffer.from(
    await readFile(new URL("fixtures/theme-plugin/themes/paper.json", import.meta.url), "utf8"),
  ).toString("base64");
  const queries = [];
  let githubListings = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/catalog.json") {
      res.writeHead(503).end();
      return;
    }
    if (url.pathname === "/repos/Sdju/projector/contents/plugins") {
      githubListings += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ type: "dir", name: "cursor" }]));
      return;
    }
    if (url.pathname === "/repos/Sdju/projector/contents/plugins/cursor/README.md") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          content: Buffer.from("# Cursor Plugin\n\nLoaded via GitHub API.\n").toString("base64"),
        }),
      );
      return;
    }
    if (url.pathname === "/repos/Sdju/projector/contents/plugins/cursor/theme.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ content: themeBase64 }));
      return;
    }
    if (url.pathname === "/repos/Sdju/projector/contents/plugins/cursor/package.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          content: Buffer.from(
            JSON.stringify({
              name: "@ai-projector/cursor",
              version: "1.0.0",
              description: "Official theme",
              keywords: ["projector-plugin"],
              projector: {
                apiVersion: 1,
                build: "vp build",
                contributes: {
                  themes: [{ id: "paper", title: "Paper", mode: "light", tokens: "theme.json" }],
                },
              },
            }),
          ).toString("base64"),
        }),
      );
      return;
    }
    const query = url.searchParams.get("text");
    queries.push(query);
    const official = query.startsWith("scope:ai-projector keywords:projector-plugin");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        objects: official
          ? [
              {
                package: {
                  name: "@ai-projector/cursor",
                  version: "1.0.0",
                  description: "Official",
                  keywords: ["projector-plugin"],
                },
              },
              { package: { name: "not-in-scope", version: "1.0.0" } },
            ]
          : [
              {
                package: {
                  name: "community-theme",
                  version: "2.0.0",
                  keywords: ["projector-plugin"],
                },
              },
              {
                package: { name: "unrelated", version: "1.0.0", keywords: ["theme"] },
              },
            ],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previousRegistry = process.env.NPM_CONFIG_REGISTRY;
  const previousGitHub = process.env.PROJECTOR_GITHUB_API;
  const previousCatalog = process.env.PROJECTOR_PLUGIN_CATALOG_URL;
  process.env.NPM_CONFIG_REGISTRY = `http://127.0.0.1:${server.address().port}`;
  process.env.PROJECTOR_GITHUB_API = process.env.NPM_CONFIG_REGISTRY;
  process.env.PROJECTOR_PLUGIN_CATALOG_URL = `${process.env.NPM_CONFIG_REGISTRY}/catalog.json`;
  onTestFinished(async () => {
    if (previousRegistry === undefined) delete process.env.NPM_CONFIG_REGISTRY;
    else process.env.NPM_CONFIG_REGISTRY = previousRegistry;
    if (previousGitHub === undefined) delete process.env.PROJECTOR_GITHUB_API;
    else process.env.PROJECTOR_GITHUB_API = previousGitHub;
    if (previousCatalog === undefined) delete process.env.PROJECTOR_PLUGIN_CATALOG_URL;
    else process.env.PROJECTOR_PLUGIN_CATALOG_URL = previousCatalog;
    await new Promise((resolve) => server.close(resolve));
  });

  expect(await searchGitHubPlugins("theme")).toHaveLength(1);
  const found = await searchPlugins("theme");
  expect(found).toEqual([
    {
      name: "@ai-projector/cursor",
      version: "1.0.0",
      description: "Official theme",
      official: true,
      source: "github:Sdju/projector#master:plugins/cursor",
      build: true,
    },
    {
      name: "community-theme",
      version: "2.0.0",
      description: undefined,
      official: false,
      source: "community-theme@2.0.0",
    },
  ]);
  expect(queries).toEqual([
    "keywords:projector-plugin theme",
    "scope:ai-projector keywords:projector-plugin theme",
  ]);
  expect(githubListings).toBe(1);

  const githubPreview = await previewPluginFromSource(
    "github:Sdju/projector#master:plugins/cursor",
  );
  expect(githubPreview.manifest.name).toBe("@ai-projector/cursor");
  expect(githubPreview.readme).toContain("Loaded via GitHub API.");
  expect(githubPreview.themes).toHaveLength(1);
  expect(githubPreview.origin).toEqual({
    kind: "git",
    url: "https://github.com/Sdju/projector",
    ref: "master",
    path: "plugins/cursor",
    commit: "master",
  });
});

test("parses a Git ref and package subdirectory", () => {
  expect(parsePluginGitSource("github:owner/repo#main:plugins/theme")).toEqual({
    url: "https://github.com/owner/repo",
    ref: "main",
    path: "plugins/theme",
  });
  expect(parsePluginGitSource("https://github.com/owner/repo.git#:packages/plugin")).toEqual({
    url: "https://github.com/owner/repo.git",
    ref: undefined,
    path: "packages/plugin",
  });
  expect(parsePluginGitSource("ssh://git@github.com/owner/repo#v1.0.0:dist/plugin")).toEqual({
    url: "ssh://git@github.com/owner/repo",
    ref: "v1.0.0",
    path: "dist/plugin",
  });
  expect(() => parsePluginGitSource("github:owner/repo#--upload-pack=evil")).toThrow(
    "Некорректный Git ref",
  );
  expect(() => parsePluginGitSource("github:owner/repo#main:../outside")).toThrow(
    "Небезопасная поддиректория",
  );
  expect(() => parsePluginGitSource("github:owner/repo#main:")).toThrow("Укажите поддиректорию");
});
