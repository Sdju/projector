import "../../../tests/helpers/builtins.mjs";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vite-plus/test";

const root = await mkdtemp(join(tmpdir(), "projector-bot-groups-api-"));
const work = join(root, "work");
const work2 = join(root, "work2");
process.env.XDG_DATA_HOME = join(root, "data");
await mkdir(join(root, "data", "projector"), { recursive: true });
await mkdir(work, { recursive: true });
await mkdir(work2, { recursive: true });
await writeFile(
  join(root, "data", "projector", "projects.json"),
  JSON.stringify({
    projects: [
      { id: "p1", name: "work", path: work, commands: [] },
      { id: "p2", name: "work2", path: work2, commands: [] },
    ],
  }),
);

const { registerAgentBackend, unregisterAgentBackend, closeHistoryStore } =
  await import("../modules/agent/index.ts");
const { createBot } = await import("../modules/agent-bots/index.ts");
const { closeRoutineStore, waitForGroupTurns } = await import("../modules/agent-routines/index.ts");

registerAgentBackend({
  id: "fake-group-api",
  label: "Fake Group API",
  async run(options) {
    options.emit("session", {
      id: `sess-${options.role?.botId ?? "x"}`,
      backend: "fake-group-api",
    });
    options.emit("done", { text: `API reply from ${options.role?.name}` });
  },
});

const botA = await createBot("Alpha", "fake-group-api", "p1", {
  roleId: "alpha",
  name: "Alpha",
  selection: {},
});
const botB = await createBot("Beta", "fake-group-api", "p1", {
  roleId: "beta",
  name: "Beta",
  selection: {},
});
const botOtherProject = await createBot("Gamma", "fake-group-api", "p2", {
  roleId: "gamma",
  name: "Gamma",
  selection: {},
});
const botGlobal = await createBot("Universal", "fake-group-api", undefined, {
  roleId: "universal",
  name: "Universal",
  selection: {},
});

const { handleApi } = await import("../app/api.ts");
const server = createServer((req, res) => void handleApi(req, res));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;

const headers = {
  Origin: base,
  "Content-Type": "application/json",
};

afterAll(async () => {
  await waitForGroupTurns();
  server.closeAllConnections();
  server.close();
  unregisterAgentBackend("fake-group-api");
  closeRoutineStore();
  closeHistoryStore();
  await rm(root, { recursive: true, force: true });
});

test("bot groups REST API CRUD, send, revision check and delete", async () => {
  const createRes = await fetch(`${base}/api/agent/bot-groups`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Review Room",
      projectId: "p1",
      memberBotIds: [botA.id, botB.id],
      replyMode: { kind: "mentions" },
    }),
  });
  expect(createRes.status).toBe(201);
  const created = await createRes.json();
  expect(created.group.name).toBe("Review Room");
  expect(created.group.members).toHaveLength(2);

  const listRes = await fetch(`${base}/api/agent/bot-groups`, { headers: { Origin: base } });
  expect(listRes.status).toBe(200);
  expect((await listRes.json()).groups.map((g) => g.id)).toContain(created.group.id);

  const content = [
    { type: "file", path: "README.md" },
    { type: "text", text: " @Alpha hello" },
  ];
  const sendRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      text: "@README.md @Alpha hello",
      content,
      revision: created.group.revision,
    }),
  });
  expect(sendRes.status).toBe(201);
  const sent = await sendRes.json();
  expect(sent.message.turns).toHaveLength(1);
  expect(sent.message.turns[0].botId).toBe(botA.id);

  await waitForGroupTurns(created.group.id);

  const msgsRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}/messages`, {
    headers: { Origin: base },
  });
  expect(msgsRes.status).toBe(200);
  const msgs = await msgsRes.json();
  expect(msgs.messages).toHaveLength(1);
  expect(msgs.hasMore).toBe(false);
  expect(msgs.messages[0].turns[0].status).toBe("done");
  expect(msgs.messages[0].turns[0].text).toBe("API reply from Alpha");

  // Send a second message and verify pagination with limit & beforeSequence
  const send2Res = await fetch(`${base}/api/agent/bot-groups/${created.group.id}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "@Beta second", revision: created.group.revision }),
  });
  expect(send2Res.status).toBe(201);
  await waitForGroupTurns(created.group.id);

  const page1Res = await fetch(
    `${base}/api/agent/bot-groups/${created.group.id}/messages?limit=1`,
    { headers: { Origin: base } },
  );
  expect(page1Res.status).toBe(200);
  const page1 = await page1Res.json();
  expect(page1.messages).toHaveLength(1);
  expect(page1.hasMore).toBe(true);
  expect(page1.messages[0].text).toBe("@Beta second");

  const page2Res = await fetch(
    `${base}/api/agent/bot-groups/${created.group.id}/messages?limit=1&beforeSequence=${page1.messages[0].sequence}`,
    { headers: { Origin: base } },
  );
  expect(page2Res.status).toBe(200);
  const page2 = await page2Res.json();
  expect(page2.messages).toHaveLength(1);
  expect(page2.hasMore).toBe(false);
  expect(page2.messages[0].text).toBe("@README.md @Alpha hello");
  expect(page2.messages[0].content).toEqual(content);

  // Update reply mode
  const updateRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ replyMode: { kind: "all" } }),
  });
  expect(updateRes.status).toBe(200);
  const updated = await updateRes.json();
  expect(updated.group.replyMode).toEqual({ kind: "all" });

  // Stale revision rejected with 409
  const staleRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify({ text: "stale", revision: 1 }),
  });
  expect(staleRes.status).toBe(409);

  // Reject bot from another project in project-scoped room
  const foreignRes = await fetch(`${base}/api/agent/bot-groups`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Foreign Room",
      projectId: "p1",
      memberBotIds: [botA.id, botOtherProject.id],
    }),
  });
  expect(foreignRes.status).toBe(400);

  // Reject project-scoped bot in universal room, allow global bot
  const badUniversalRes = await fetch(`${base}/api/agent/bot-groups`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Bad Universal",
      memberBotIds: [botA.id],
    }),
  });
  expect(badUniversalRes.status).toBe(400);

  const okUniversalRes = await fetch(`${base}/api/agent/bot-groups`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Global Room",
      memberBotIds: [botGlobal.id],
    }),
  });
  expect(okUniversalRes.status).toBe(201);
  const okUniversal = await okUniversalRes.json();
  await fetch(`${base}/api/agent/bot-groups/${okUniversal.group.id}`, {
    method: "DELETE",
    headers,
  });

  // Reject replyMode referencing a non-member bot
  const badReplyModeRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ replyMode: { kind: "bot", botId: botOtherProject.id } }),
  });
  expect(badReplyModeRes.status).toBe(400);

  // Stop endpoint accepts optional turnId and returns group/messages
  const stopRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}/stop`, {
    method: "POST",
    headers,
    body: JSON.stringify({ turnId: "non-existent-turn" }),
  });
  expect(stopRes.status).toBe(200);
  expect((await stopRes.json()).stopped).toBe(0);

  // Deleting a member bot removes it from the group
  const delBotRes = await fetch(`${base}/api/agent/bots/${botB.id}`, {
    method: "DELETE",
    headers: { Origin: base },
  });
  expect(delBotRes.status).toBe(200);
  const afterBotDelRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}`, {
    headers: { Origin: base },
  });
  expect(afterBotDelRes.status).toBe(200);
  expect((await afterBotDelRes.json()).group.members.map((m) => m.botId)).toEqual([botA.id]);

  // Delete group
  const delRes = await fetch(`${base}/api/agent/bot-groups/${created.group.id}`, {
    method: "DELETE",
    headers: { Origin: base },
  });
  expect(delRes.status).toBe(200);
  expect((await delRes.json()).groups).toHaveLength(0);
});
