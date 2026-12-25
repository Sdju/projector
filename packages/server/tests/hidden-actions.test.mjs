import { createServer } from "node:http";
import { once } from "node:events";
import { expect, onTestFinished, test } from "vite-plus/test";
import { handleApi } from "../app/api.ts";

test("hidden actions persist independently and can be restored", async () => {
  const server = createServer((req, res) => void handleApi(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `${base}/api/ide/hidden-actions`;
  const set = (id, hidden) =>
    fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ id, hidden }),
    });
  expect(await (await fetch(url)).json()).toEqual({ hidden: [] });
  const results = await Promise.all([set("sidebar:search", true), set("toolbar:media", true)]);
  expect(results.map((response) => response.status)).toEqual([200, 200]);
  expect((await (await fetch(url)).json()).hidden.sort()).toEqual([
    "sidebar:search",
    "toolbar:media",
  ]);
  expect(await (await set("sidebar:search", false)).json()).toEqual({ hidden: ["toolbar:media"] });
  expect((await set("", true)).status).toBe(400);
  expect((await set("toolbar:media", "false")).status).toBe(400);
});

test("action order persists per panel and validates input", async () => {
  const server = createServer((req, res) => void handleApi(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `${base}/api/ide/action-order`;
  const set = (scope, ids) =>
    fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ scope, ids }),
    });
  expect((await set("sidebar", ["git", "files"])).status).toBe(200);
  expect((await set("toolbar", ["settings", "media"])).status).toBe(200);
  expect(await (await fetch(url)).json()).toEqual({
    sidebar: ["git", "files"],
    toolbar: ["settings", "media"],
  });
  expect((await set("sidebar", ["git", "git"])).status).toBe(400);
});

test("action order batch updates both sidebar keys atomically and keeps other scopes", async () => {
  const { chmod } = await import("node:fs/promises");
  const { dataDir } = await import("../../core/modules/app-paths/index.ts");
  const server = createServer((req, res) => void handleApi(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `${base}/api/ide/action-order`;
  const put = (body) =>
    fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify(body),
    });
  expect(
    (
      await put({
        updates: [
          { scope: "sidebar-layout:batch-p1", ids: ["left:files", "right:git"] },
          { scope: "sidebar-align:batch-p1", ids: ["start:files", "end:git"] },
        ],
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await put({
        updates: [
          { scope: "sidebar-layout:batch-p2", ids: ["right:files"] },
          { scope: "sidebar-align:batch-p2", ids: ["end:files"] },
        ],
      })
    ).status,
  ).toBe(200);

  const batch = await put({
    updates: [
      { scope: "sidebar-layout:batch-p1", ids: ["right:files", "left:git"] },
      { scope: "sidebar-align:batch-p1", ids: ["end:files", "start:git"] },
    ],
  });
  expect(batch.status).toBe(200);
  const order = await batch.json();
  expect(order["sidebar-layout:batch-p1"]).toEqual(["right:files", "left:git"]);
  expect(order["sidebar-align:batch-p1"]).toEqual(["end:files", "start:git"]);
  expect(order["sidebar-layout:batch-p2"]).toEqual(["right:files"]);
  expect(order["sidebar-align:batch-p2"]).toEqual(["end:files"]);

  // Invalid second entry must not apply the valid first entry.
  const rejected = await put({
    updates: [
      { scope: "sidebar-layout:batch-p1", ids: ["left:files"] },
      { scope: "sidebar-align:batch-p1", ids: ["start:files", "start:files"] },
    ],
  });
  expect(rejected.status).toBe(400);
  expect((await put({ updates: [] })).status).toBe(400);
  expect(
    (
      await put({
        updates: [
          { scope: "sidebar-layout:batch-p1", ids: [] },
          { scope: "sidebar-layout:batch-p1", ids: ["left:git"] },
        ],
      })
    ).status,
  ).toBe(400);
  expect((await put({ scope: "__proto__", ids: ["left:files"] })).status).toBe(400);
  expect(
    (
      await put({
        updates: [{ scope: "constructor", ids: ["left:files"] }],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await put({
        updates: [{ scope: "prototype", ids: ["left:files"] }],
      })
    ).status,
  ).toBe(400);
  const afterInvalid = await (await fetch(url)).json();
  expect(afterInvalid["sidebar-layout:batch-p1"]).toEqual(["right:files", "left:git"]);
  expect(afterInvalid["sidebar-align:batch-p1"]).toEqual(["end:files", "start:git"]);

  // Real filesystem write failure leaves both keys untouched.
  if (process.platform !== "win32" && process.getuid() !== 0) {
    await chmod(dataDir(), 0o555);
    try {
      const failed = await put({
        updates: [
          { scope: "sidebar-layout:batch-p1", ids: ["left:files"] },
          { scope: "sidebar-align:batch-p1", ids: ["start:files"] },
        ],
      });
      expect(failed.ok).toBe(false);
    } finally {
      await chmod(dataDir(), 0o755);
    }
    const afterFailure = await (await fetch(url)).json();
    expect(afterFailure["sidebar-layout:batch-p1"]).toEqual(["right:files", "left:git"]);
    expect(afterFailure["sidebar-align:batch-p1"]).toEqual(["end:files", "start:git"]);
  }
});
