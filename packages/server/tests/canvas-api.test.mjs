import "../../../tests/helpers/builtins.mjs";
import { createServer } from "node:http";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { attachEventStream } from "../modules/events/index.ts";
import { handleApi } from "../app/api.ts";

async function withServer(run) {
  const directory = await mkdtemp(join(tmpdir(), "projector-canvas-api-"));
  const project = await realpath(await mkdtemp(join(directory, "project-")));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = join(directory, "data");
  await mkdir(join(directory, "data", "projector"), { recursive: true });
  await writeFile(
    join(directory, "data", "projector", "projects.json"),
    JSON.stringify({
      projects: [
        { id: "p1", name: "Project", path: project, commands: [] },
        { id: "p2", name: "Other", path: directory, commands: [] },
      ],
    }),
  );
  const server = createServer((req, res) => {
    void handleApi(req, res).then((handled) => {
      if (!handled) res.writeHead(404).end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(origin);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const request = (origin, path, method = "GET", body) =>
  fetch(`${origin}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: origin },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

test("Canvas persists scoped blocks, validates updates and rejects stale writers", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const first = { id: "first", type: "text", text: "Привет" };
    const body = { title: "План", blocks: [first] };
    expect(
      (await fetch(origin + path, { method: "POST", body: JSON.stringify(body) })).status,
    ).toBe(403);
    expect((await request(origin, path, "POST", { ...body, blocks: [first, first] })).status).toBe(
      400,
    );
    const created = await (await request(origin, path, "POST", body)).json();
    expect(created).toMatchObject({ ...body, revision: 1 });
    const url = path + "/" + created.id;
    expect(await (await request(origin, path)).json()).toEqual([
      { id: created.id, title: body.title, revision: 1 },
    ]);
    expect((await request(origin, url.replace("/p1/", "/p2/"))).status).toBe(404);
    expect(await (await request(origin, path.replace("/p1/", "/p2/"))).json()).toEqual([]);
    const update = {
      baseRevision: 1,
      upsert: [{ id: "second", type: "stat", label: "Итого", value: 2 }],
    };
    expect((await request(origin, url, "PUT", { ...update, remove: ["missing"] })).status).toBe(
      400,
    );
    const writes = await Promise.all([
      request(origin, url, "PUT", update),
      request(origin, url, "PUT", update),
    ]);
    expect(writes.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await (await request(origin, url)).json()).toMatchObject({
      blocks: [first, ...update.upsert],
      revision: 2,
    });
    expect(
      await (await request(origin, url, "PUT", { baseRevision: 2, remove: ["first"] })).json(),
    ).toMatchObject({ blocks: update.upsert, revision: 3 });
  });
});

test("Canvas archive and rename keep blocks and reject stale writes", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const blocks = [{ id: "a", type: "text", text: "draft" }];
    const doc = await (await request(origin, path, "POST", { title: "Draft", blocks })).json();
    const change = (action, baseRevision, args = {}) =>
      request(origin, path + "/" + doc.id, "PUT", { action, baseRevision, ...args });
    expect((await change("rename", 1, { title: " " })).status).toBe(400);
    expect(await (await change("rename", 1, { title: "Plan" })).json()).toMatchObject({
      title: "Plan",
      revision: 2,
      blocks,
    });
    expect((await change("archive", 1)).status).toBe(409);
    expect(await (await change("archive", 2)).json()).toMatchObject({
      archived: true,
      revision: 3,
      blocks,
    });
    expect(await (await request(origin, path)).json()).toEqual([
      { id: doc.id, title: "Plan", revision: 3, archived: true },
    ]);
    expect(
      (await request(origin, path + "/" + doc.id, "PUT", { baseRevision: 3, remove: ["a"] }))
        .status,
    ).toBe(409);
    expect(await (await change("restore", 3)).json()).toEqual({
      ...doc,
      title: "Plan",
      revision: 4,
    });
  });
});

test("Canvas broadcasts only committed revisions without document content", async () => {
  await withServer(async (origin) => {
    const events = [];
    const stream = attachEventStream("canvas-test", false, (event, data) => {
      if (event === "canvas-changed") events.push(data);
    });
    try {
      const path = "/api/projects/p1/canvases";
      const { id } = await (
        await request(origin, path, "POST", { title: "Private", blocks: [] })
      ).json();
      const url = path + "/" + id;
      await request(origin, url);
      const edit = { baseRevision: 1, upsert: [{ id: "b", type: "text", text: "private" }] };
      expect((await request(origin, url, "PUT", edit)).status).toBe(200);
      expect((await request(origin, url, "PUT", edit)).status).toBe(409);
      for (const [index, action] of ["rename", "archive", "restore"].entries()) {
        expect(
          (
            await request(origin, url, "PUT", {
              baseRevision: index + 2,
              action,
              ...(action === "rename" ? { title: "New" } : {}),
            })
          ).status,
        ).toBe(200);
      }
      expect(events).toEqual(
        [1, 2, 3, 4, 5].map((revision) => ({ projectId: "p1", id, revision })),
      );
    } finally {
      stream.close();
    }
  });
});

test("Canvas applies order to the post-patch IDs and rejects incomplete, duplicate or stale moves", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, type: "text", text: id }));
    const { id } = await (
      await request(origin, path, "POST", { title: "План", blocks: [a, b] })
    ).json();
    const url = path + "/" + id;
    const patch = (order, extra = {}) =>
      request(origin, url, "PUT", { baseRevision: 1, order, ...extra });
    for (const order of [[], ["a"], ["a", "a"], ["a", "c"]])
      expect((await patch(order, { upsert: [{ ...a, text: "fail" }] })).status).toBe(400);
    expect(await (await patch(["b", "a"])).json()).toMatchObject({ blocks: [b, a], revision: 2 });
    expect((await patch(["a", "b"])).status).toBe(409);
    expect(
      await (await patch(["c", "b"], { baseRevision: 2, remove: ["a"], upsert: [c] })).json(),
    ).toMatchObject({ blocks: [c, b], revision: 3 });
    expect(await (await request(origin, url)).json()).toMatchObject({
      blocks: [c, b],
      revision: 3,
    });
  });
});

test("Canvas validates the whole layout and workflow fields before replacing a revision", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const group = { id: "g", type: "group", layout: "card", children: ["a"] };
    const action = {
      id: "a",
      type: "workflow",
      workflowId: "user/demo",
      label: "Запуск",
      fields: [{ name: "topic", label: "Тема", type: "text" }],
    };
    const create = (blocks) => request(origin, path, "POST", { title: "Вкладка", blocks });
    for (const invalid of [
      [group],
      [group, { ...group, id: "a", children: ["g"] }],
      [group, action, { ...group, id: "extra" }],
      [{ ...action, fields: [...action.fields, ...action.fields] }],
      [{ ...action, command: "ide.git.commit" }],
    ]) {
      expect((await create(invalid)).status).toBe(400);
    }
    const doc = await (await create([group, action])).json();
    const url = path + "/" + doc.id;
    expect((await request(origin, url, "PUT", { baseRevision: 1, remove: ["a"] })).status).toBe(
      400,
    );
    expect(await (await request(origin, url)).json()).toEqual(doc);
    const replacement = { id: "g", type: "heading", text: "Готово" };
    expect(
      await (
        await request(origin, url, "PUT", { baseRevision: 1, remove: ["a"], upsert: [replacement] })
      ).json(),
    ).toMatchObject({ blocks: [replacement], revision: 2 });
  });
});

test("Canvas agent binds one executor to an existing text output", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const out = { id: "out", type: "text", text: "" };
    const agent = {
      id: "ask",
      type: "agent",
      prompt: "Сводка",
      label: "Обновить",
      target: "out",
      executor: { chat: "chat1" },
    };
    const create = (blocks) => request(origin, path, "POST", { title: "Отчёт", blocks });
    for (const blocks of [
      [agent],
      [agent, { ...out, type: "heading", text: "H" }],
      [{ ...agent, executor: { role: "r", chat: "c" } }, out],
      [{ ...agent, executor: { chat: " " } }, out],
    ])
      expect((await create(blocks)).status).toBe(400);
    const { id } = await (await create([out, agent])).json();
    const url = path + "/" + id;
    expect((await request(origin, url, "PUT", { baseRevision: 1, remove: ["out"] })).status).toBe(
      400,
    );
    expect(
      (
        await request(origin, url, "PUT", {
          baseRevision: 1,
          upsert: [{ ...agent, executor: { role: "review" } }],
        })
      ).status,
    ).toBe(200);
  });
});

test("Canvas persists view blocks, shared script, data, and key-level PATCH /data", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const created = await (
      await request(origin, path, "POST", {
        title: "Калькулятор",
        script: "const x = usePersist('x', 1); return { x };",
        data: { x: 2, note: "start" },
        blocks: [
          {
            id: "calc",
            type: "view",
            template: "<Card title='Calc'>{{ x }}</Card>",
            script: "const y = ref(3); return { y };",
          },
        ],
      })
    ).json();
    expect(created).toMatchObject({
      revision: 1,
      script: "const x = usePersist('x', 1); return { x };",
      data: { x: 2, note: "start" },
    });
    const url = path + "/" + created.id;

    // PATCH /data merges keys without requiring baseRevision
    const patchedData = await (
      await request(origin, url + "/data", "PATCH", {
        set: { x: 10, extra: [1, 2] },
        remove: ["note"],
      })
    ).json();
    expect(patchedData).toMatchObject({
      revision: 2,
      data: { x: 10, extra: [1, 2] },
    });

    // Rejects overlapping set/remove and prototype keys
    expect(
      (await request(origin, url + "/data", "PATCH", { set: { a: 1 }, remove: ["a"] })).status,
    ).toBe(400);
    expect(
      (await request(origin, url + "/data", "PATCH", { set: { constructor: 1 } })).status,
    ).toBe(400);

    // PUT supports script null-clear + setData/removeData. The base revision predates the data
    // write: data alone does not conflict with blocks, script, and metadata.
    const updated = await (
      await request(origin, url, "PUT", {
        baseRevision: 1,
        script: null,
        setData: { total: 42 },
        removeData: ["extra"],
      })
    ).json();
    expect(updated.revision).toBe(3);
    expect(updated.script).toBeUndefined();
    expect(updated.data).toEqual({ x: 10, total: 42 });

    // A structural change after the base revision still conflicts.
    expect(
      (await request(origin, url, "PUT", { baseRevision: 2, setData: { total: 1 } })).status,
    ).toBe(409);

    // Archived canvas rejects PATCH /data
    expect((await request(origin, url, "PUT", { baseRevision: 3, action: "archive" })).status).toBe(
      200,
    );
    expect((await request(origin, url + "/data", "PATCH", { set: { x: 99 } })).status).toBe(409);
  });
});

test("Canvas history survives reopening, isolates projects and rolls back with exact revision", async () => {
  await withServer(async (origin) => {
    const path = "/api/projects/p1/canvases";
    const doc = await (
      await request(origin, path, "POST", {
        title: "Old",
        blocks: [],
        script: "return {}",
        data: { a: 1 },
      })
    ).json();
    const url = path + "/" + doc.id;
    await request(origin, url, "PUT", {
      baseRevision: 1,
      script: null,
      upsert: [{ type: "text", id: "one", text: "changed" }],
    });
    await request(origin, url + "/data", "PATCH", { set: { a: 2 } });
    expect(await (await request(origin, url + "/history")).json()).toMatchObject([
      { revision: 2 },
      { revision: 1 },
    ]);
    expect((await request(origin, url.replace("p1", "p2") + "/history")).status).toBe(404);
    const rollback = { action: "rollback", baseRevision: 2, revision: 1 };
    expect((await request(origin, url, "PUT", rollback)).status).toBe(409);
    const restored = await (
      await request(origin, url, "PUT", { ...rollback, baseRevision: 3 })
    ).json();
    expect(restored).toEqual({ ...doc, revision: 4 });
    expect(
      (await request(origin, url + "/data", "PATCH", { baseRevision: 3, set: { a: 99 } })).status,
    ).toBe(409);
    expect(
      await (
        await request(origin, url, "PUT", { ...rollback, baseRevision: 4, revision: 3 })
      ).json(),
    ).toMatchObject({ revision: 5, data: { a: 2 }, blocks: [{ id: "one" }] });
    // Concurrent edits to independent keys still share a structural revision.
    for (const key of ["first", "second"]) {
      expect(
        (await request(origin, url + "/data", "PATCH", { baseRevision: 5, set: { [key]: true } }))
          .status,
      ).toBe(200);
    }
    expect(await (await request(origin, url, "GET")).json()).toMatchObject({
      data: { first: true, second: true },
    });
  });
});
