import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import "../../../tests/helpers/builtins.mjs";
import { handleApi } from "../app/api.ts";
import { closeHistoryStore } from "../modules/agent/history-store.ts";

async function withServer(run) {
  const directory = await mkdtemp(join(tmpdir(), "projector-roles-api-"));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = directory;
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
    closeHistoryStore();
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("roles API reads, saves and resets a service role", async () => {
  await withServer(async (origin) => {
    const initial = await fetch(`${origin}/api/agent/roles`);
    expect(initial.status).toBe(200);
    expect(initial.headers.get("cache-control")).toBe("no-store");
    const first = await initial.json();
    expect(first.roles.map((role) => role.id)).toEqual([
      "doctor",
      "lens",
      "judge",
      "listener",
      "commit-message",
    ]);
    expect(first.roles.every((role) => role.inherited)).toBe(true);
    expect(first.roles.find((role) => role.id === "listener").media).toEqual({
      capability: "speech.transcribe",
    });

    const denied = await fetch(`${origin}/api/agent/roles/lens`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: { provider: "test:model" } }),
    });
    expect(denied.status).toBe(403);

    const savedResponse = await fetch(`${origin}/api/agent/roles/lens`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ selection: { provider: "test:model" } }),
    });
    expect(savedResponse.status).toBe(200);
    const saved = await savedResponse.json();
    expect(saved.roles.find((role) => role.id === "lens")).toMatchObject({
      selection: { provider: "test:model" },
      inherited: false,
    });

    const readAgain = await (await fetch(`${origin}/api/agent/roles`)).json();
    expect(readAgain.roles.find((role) => role.id === "lens").selection.provider).toBe(
      "test:model",
    );

    const resetResponse = await fetch(`${origin}/api/agent/roles/lens/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: "{}",
    });
    expect(resetResponse.status).toBe(200);
    const reset = await resetResponse.json();
    expect(reset.roles.find((role) => role.id === "lens").inherited).toBe(true);

    const listenerResponse = await fetch(`${origin}/api/agent/roles/listener`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        selection: { provider: "test:whisper-1" },
        prompt: "Projector, TypeScript, Sdju",
      }),
    });
    expect(listenerResponse.status).toBe(200);
    const listener = (await listenerResponse.json()).roles.find((role) => role.id === "listener");
    expect(listener).toMatchObject({
      selection: { provider: "test:whisper-1" },
      prompt: "Projector, TypeScript, Sdju",
      inherited: false,
      media: { capability: "speech.transcribe" },
    });
    const listenerRead = (await (await fetch(`${origin}/api/agent/roles`)).json()).roles.find(
      (role) => role.id === "listener",
    );
    expect(listenerRead.prompt).toBe("Projector, TypeScript, Sdju");

    // Chat-model service roles keep their own fixed prompts: a stray context is not stored.
    const doctor = await fetch(`${origin}/api/agent/roles/doctor`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ selection: { provider: "test:model" }, prompt: "чужой контекст" }),
    });
    expect(doctor.status).toBe(200);
    expect((await doctor.json()).roles.find((role) => role.id === "doctor").prompt).toBeUndefined();

    const listenerReset = await fetch(`${origin}/api/agent/roles/listener/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: "{}",
    });
    expect(listenerReset.status).toBe(200);
    const listenerCleared = (await listenerReset.json()).roles.find(
      (role) => role.id === "listener",
    );
    expect(listenerCleared.inherited).toBe(true);
    expect(listenerCleared.prompt).toBeUndefined();

    const bad = await fetch(`${origin}/api/agent/roles/unknown`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        role: { name: "Неизвестная", agent: "projector", selection: {} },
      }),
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain("Неизвестная");
  });
});

test("roles API creates, updates and deletes a chat role", async () => {
  await withServer(async (origin) => {
    const createdResponse = await fetch(`${origin}/api/agent/roles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        role: {
          name: "Ревьюер",
          description: "Проверяет изменения",
          agent: "projector",
          selection: { provider: "test:model" },
          prompt: "{system}\n\n{role}",
          template: true,
        },
      }),
    });
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
    const role = created.created;
    expect(role).toMatchObject({
      kind: "chat",
      name: "Ревьюер",
      agent: "projector",
      prompt: "{system}\n\n{role}",
      template: true,
    });
    expect(role.id).toMatch(/^role-/);
    expect(created.roles.map((item) => item.id)).toContain(role.id);

    const snapshot = {
      roleId: role.id,
      name: role.name,
      selection: role.selection,
      prompt: role.prompt,
      template: role.template,
    };
    const historyWrite = await fetch(`${origin}/api/agent/history/role-chat`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ turns: [], role: snapshot }),
    });
    expect(historyWrite.status).toBe(200);
    const historyRead = await (await fetch(`${origin}/api/agent/history/role-chat`)).json();
    expect(historyRead.role).toEqual(snapshot);

    const savedResponse = await fetch(`${origin}/api/agent/roles/${role.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        role: { ...role, name: "Старший ревьюер", selection: { provider: "test:other" } },
      }),
    });
    expect(savedResponse.status).toBe(200);
    const saved = await savedResponse.json();
    expect(saved.roles.find((item) => item.id === role.id)).toMatchObject({
      name: "Старший ревьюер",
      selection: { provider: "test:other" },
    });

    const deletedResponse = await fetch(`${origin}/api/agent/roles/${role.id}`, {
      method: "DELETE",
      headers: { Origin: origin },
    });
    expect(deletedResponse.status).toBe(200);
    const deleted = await deletedResponse.json();
    expect(deleted.roles.some((item) => item.id === role.id)).toBe(false);

    const serviceDelete = await fetch(`${origin}/api/agent/roles/doctor`, {
      method: "DELETE",
      headers: { Origin: origin },
    });
    expect(serviceDelete.status).toBe(400);
  });
});

test("history API keeps the messages waiting for the answer", async () => {
  await withServer(async (origin) => {
    const queue = [
      {
        id: "queued-1",
        text: "после ответа",
        parts: [
          { type: "text", text: "после ответа" },
          { type: "file", path: "src/app.ts", range: { from: 3, to: 9 } },
        ],
        form: { source: "<Form />", values: { next: "a" }, summary: "Дальше" },
        auto: "job-1",
        autoTitle: "Проверка",
      },
    ];
    const write = await fetch(`${origin}/api/agent/history/queue-chat`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ turns: [], queue }),
    });
    expect(write.status).toBe(200);
    const writeBody = await write.json();
    expect(writeBody.ok).toBe(true);
    expect(writeBody.queue).toEqual(queue);
    expect(writeBody.turns).toBeUndefined();

    const read = await (await fetch(`${origin}/api/agent/history/queue-chat`)).json();
    expect(read.queue).toEqual(queue);

    const cleared = await fetch(`${origin}/api/agent/history/queue-chat`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ turns: [], queue: [] }),
    });
    expect(cleared.status).toBe(200);
    expect((await (await fetch(`${origin}/api/agent/history/queue-chat`)).json()).queue).toBeNull();
  });
});

test("roles avatar API uploads and serves a validated PNG image", async () => {
  await withServer(async (origin) => {
    // Minimal valid 1x1 transparent PNG
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const upload = await fetch(`${origin}/api/agent/roles/avatar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ base64: pngBase64, mime: "image/png" }),
    });
    expect(upload.status).toBe(201);
    const saved = await upload.json();
    expect(saved.file).toMatch(/^[a-f0-9]{16}\.png$/);
    expect(saved.url).toBe(`/api/agent/roles/avatars/${saved.file}`);

    const fetched = await fetch(`${origin}${saved.url}`);
    expect(fetched.status).toBe(200);
    expect(fetched.headers.get("content-type")).toBe("image/png");
    expect((await fetched.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const badMime = await fetch(`${origin}/api/agent/roles/avatar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        base64: Buffer.from("<svg/>").toString("base64"),
        mime: "image/svg+xml",
      }),
    });
    expect(badMime.status).toBe(400);

    const badMagic = await fetch(`${origin}/api/agent/roles/avatar`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        base64: Buffer.from("not-a-png").toString("base64"),
        mime: "image/png",
      }),
    });
    expect(badMagic.status).toBe(400);
  });
});
