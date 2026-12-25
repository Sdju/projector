import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createServer, loadConfigFromFile } from "vite-plus";

/**
 * Vite server of a browser fixture, run apart from the test worker: the Vite+ dev server crashes
 * natively now and then, and that must cost a retried test, not the whole Vitest worker.
 * The spec comes in PROJECTOR_FIXTURE; commands (`restart`, `close`) come in on stdin.
 */
const { pages, responses = [] } = JSON.parse(process.env.PROJECTOR_FIXTURE);
const directory =
  process.env.PROJECTOR_FIXTURE_DIR ?? (await mkdtemp(join(tmpdir(), "projector-fixture-")));
const loaded = await loadConfigFromFile({ command: "serve", mode: "development" });
// Scan the actual fixture imports before serving them. An empty entries list left
// dependencies to be discovered in successive browser requests, invalidating old
// optimized URLs while that first page was still loading (504 Outdated Optimize Dep).
await mkdir(directory, { recursive: true });
const entries = await Promise.all(
  Object.values(pages).map(async (html, index) => {
    const path = join(directory, `entry-${index}.html`);
    await writeFile(path, html);
    return path;
  }),
);
// Temporary HTML lives outside the checkout, so resolve its bare package imports
// from the same dependency root as the application's Vue modules.
const entryPackages = [
  ...new Set(
    Object.values(pages).flatMap((html) =>
      [...html.matchAll(/(?:from\s*|import\s*(?:\(\s*)?)["']([^"']+)["']/g)]
        .map((match) => match[1])
        .filter((id) => !/^(?:[./~]|https?:|data:)/.test(id))
        .map((id) => (id.startsWith("@") ? id.split("/").slice(0, 2).join("/") : id.split("/")[0])),
    ),
  ),
];
const matches = (rule, url) =>
  (rule.equals === undefined || rule.equals === url) &&
  (rule.startsWith === undefined || url.startsWith(rule.startsWith)) &&
  (rule.includes === undefined || url.includes(rule.includes));
const fixture = {
  name: "browser-fixture",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? "";
      const page = pages[url.split("?")[0]];
      if (page !== undefined) {
        res.setHeader("Content-Type", "text/html");
        void server.transformIndexHtml(url, page).then((body) => res.end(body), next);
        return;
      }
      if (url === "/__tick") {
        setTimeout(() => res.end("ok"), 5);
        return;
      }
      const rule = responses.find((item) => matches(item, url));
      if (!rule) return next();
      res.statusCode = rule.status ?? 200;
      if (rule.type) res.setHeader("Content-Type", rule.type);
      res.end(rule.body ?? "");
    });
  },
};
const server = await createServer({
  ...loaded.config,
  configFile: false,
  // Headless fixtures inspect DOM and runtime errors without a DevTools source viewer.
  dev: { ...loaded.config.dev, sourcemap: false },
  // Fixture pages live in memory and reference virtual /@id/ HTML proxies; bundledDev serves them
  // as an SPA fallback instead of modules, so browser fixtures use the regular dev pipeline.
  experimental: { ...loaded.config.experimental, bundledDev: false },
  // API/PTY state and whole-repository FEOD checks belong to the app and the separate gate.
  plugins: [
    ...loaded.config.plugins.filter(
      (plugin) => !["projector-api", "projector-feod"].includes(plugin.name),
    ),
    fixture,
  ],
  cacheDir: join(directory, "vite-cache"),
  resolve: {
    ...loaded.config.resolve,
    dedupe: [...new Set([...(loaded.config.resolve?.dedupe ?? []), ...entryPackages])],
  },
  optimizeDeps: { ...loaded.config.optimizeDeps, entries },
  server: {
    ...loaded.config.server,
    host: "127.0.0.1",
    port: 0,
    strictPort: false,
    // Pages come from memory and responses are static: this server never needs a watcher.
    // Watching the checkout instead cost thousands of inotify watches per fixture (the gitignored
    // `.samples` clones alone take ~9k directories) and exhausted max_user_watches during a run.
    watch: null,
  },
  logLevel: "error",
});
await server.listen();
const port = () => server.httpServer.address().port;
console.log(`ready ${port()}`);
for await (const line of createInterface({ input: process.stdin })) {
  if (line === "restart") {
    await server.restart();
    console.log(`restarted ${port()}`);
  } else if (line === "close") break;
}
await server.close();
await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
process.exit(0);
