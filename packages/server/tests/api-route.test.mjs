import "../../../tests/helpers/builtins.mjs";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { defineRoute } from "../modules/api-route/index.ts";
import { ConflictError, HttpError } from "../modules/http/index.ts";
import { createRouteDispatcher, json, readBody } from "../modules/transport/index.ts";

async function withServer(routes, run) {
  const directory = await mkdtemp(join(tmpdir(), "projector-api-route-"));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = join(directory, "data");
  await mkdir(join(directory, "data", "projector"), { recursive: true });
  await writeFile(
    join(directory, "data", "projector", "projects.json"),
    JSON.stringify({ projects: [{ id: "p 1", name: "Project", path: directory, commands: [] }] }),
  );
  const dispatch = createRouteDispatcher(routes);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const context = { req, res, url, path: url.pathname, method: req.method ?? "GET" };
    try {
      if (await dispatch(context)) return;
      const allow = dispatch.allowed(url.pathname);
      if (allow) {
        res.setHeader("Allow", allow.join(", "));
        json(res, 405, { error: "Метод не поддерживается" });
      } else json(res, 404, { error: "Не найден" });
    } catch (error) {
      json(res, error instanceof HttpError ? error.status : 400, { error: error.message });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await run((path, method = "GET", body, headers = { Origin: origin }) =>
      fetch(`${origin}${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        ...(body === undefined
          ? {}
          : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      }),
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("JSON bodies are bounded objects and responses default to no-store", async () => {
  const routes = [
    {
      method: "POST",
      path: "/api/echo",
      handler: async ({ req, res }) => json(res, 200, await readBody(req, 64)),
    },
    {
      method: "GET",
      path: "/api/cached",
      handler: ({ res }) => {
        res.setHeader("Cache-Control", "private, max-age=60");
        json(res, 200, {});
      },
    },
  ];
  await withServer(routes, async (request) => {
    const echo = await request("/api/echo", "POST", { a: 1 });
    expect(echo.status).toBe(200);
    expect(echo.headers.get("cache-control")).toBe("no-store");
    expect(await echo.json()).toEqual({ a: 1 });
    expect(await (await request("/api/echo", "POST")).json()).toEqual({});
    expect((await request("/api/echo", "POST", [1, 2])).status).toBe(400);
    expect((await request("/api/echo", "POST", "null")).status).toBe(400);
    expect((await request("/api/echo", "POST", "{oops")).status).toBe(400);
    expect((await request("/api/echo", "POST", { text: "x".repeat(100) })).status).toBe(413);
    // The connection stays usable after a rejected body.
    expect((await request("/api/echo", "POST", { b: 2 })).status).toBe(200);
    expect((await request("/api/cached")).headers.get("cache-control")).toBe("private, max-age=60");
    const wrong = await request("/api/echo", "DELETE");
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("allow")).toBe("POST");
    expect((await request("/api/missing")).status).toBe(404);
  });
});

test("defineRoute checks access before the project, decodes params and validates the body", async () => {
  const seen = [];
  const routes = [
    defineRoute({
      method: "PUT",
      path: "/api/projects/:id/things/:name",
      access: "write",
      denied: "Только со страницы",
      project: "param",
      body: z.object({ count: z.number().int() }),
      handler: ({ project, params, body }) => {
        seen.push(params.name);
        return { project: project.id, count: body.count };
      },
    }),
    defineRoute({
      method: ["GET", "POST"],
      path: "/api/things",
      access: "read",
      project: "optional-input",
      body: true,
      handler: ({ project }) => ({ project: project?.id ?? null }),
    }),
    defineRoute({
      method: "POST",
      path: "/api/conflict",
      access: "public",
      handler: () => {
        throw new ConflictError("Уже занято");
      },
    }),
  ];
  await withServer(routes, async (request) => {
    const path = "/api/projects/p%201/things/a%2Fb";
    expect((await request(path, "PUT", { count: 1 }, {})).status).toBe(403);
    expect((await request("/api/projects/missing/things/x", "PUT", { count: 1 }, {})).status).toBe(
      403,
    );
    expect((await request("/api/projects/missing/things/x", "PUT", { count: 1 })).status).toBe(404);
    const invalid = await request(path, "PUT", { count: "1" });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toMatch(/^count: /);
    const saved = await request(path, "PUT", { count: 2 });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ project: "p 1", count: 2 });
    expect(seen).toEqual(["a/b"]);

    expect(await (await request("/api/things?projectId=p%201")).json()).toEqual({
      project: "p 1",
    });
    expect(await (await request("/api/things", "POST", { projectId: "p 1" })).json()).toEqual({
      project: "p 1",
    });
    expect(await (await request("/api/things")).json()).toEqual({ project: null });
    expect((await request("/api/things?projectId=missing")).status).toBe(404);
    expect((await request("/api/conflict", "POST")).status).toBe(409);
  });
});
