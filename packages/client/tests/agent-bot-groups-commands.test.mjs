import { afterEach, expect, test, vi } from "vite-plus/test";
import { registerBotGroupCommands } from "../modules/agent/model/bot-group-commands.ts";

const commands = new Map();
const executed = [];
registerBotGroupCommands(
  (id, _title, run, _enabled, _requires, meta) => commands.set(id, { run, meta }),
  "p1",
  { executeCommand: async (...args) => executed.push(args) },
);

const group = {
  id: "grp-abcdef123456",
  name: "Команда",
  projectId: "p1",
  members: [
    { botId: "bot-000000000001", chatId: "c1", joinedAt: 1 },
    { botId: "bot-000000000002", chatId: "c2", joinedAt: 1 },
  ],
  replyMode: { kind: "mentions" },
  revision: 3,
  createdAt: 1,
  updatedAt: 1,
};

const reply = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });

let sentPayload = null;

function stubApi() {
  sentPayload = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      const href = String(url);
      if (href === "/api/agent/bot-groups" && !init?.method) return reply({ groups: [group] });
      if (href === "/api/agent/bot-groups" && init?.method === "POST") {
        const body = JSON.parse(init.body);
        const created = { ...group, name: body.name, projectId: body.projectId };
        return reply({ group: created, groups: [created] }, true, 201);
      }
      if (href === `/api/agent/bot-groups/${group.id}` && init?.method === "PUT") {
        const body = JSON.parse(init.body);
        const updated = { ...group, name: body.name ?? group.name, revision: group.revision + 1 };
        return reply({ group: updated, groups: [updated] });
      }
      if (href === `/api/agent/bot-groups/${group.id}` && init?.method === "DELETE") {
        return reply({ groups: [] });
      }
      if (href === `/api/agent/bot-groups/${group.id}/messages` && init?.method === "POST") {
        sentPayload = JSON.parse(init.body);
        return reply(
          {
            message: {
              id: sentPayload.messageId ?? "msg-1",
              sequence: 1,
              groupId: group.id,
              author: { kind: "owner" },
              text: sentPayload.text,
              createdAt: 2,
              turns: [],
            },
          },
          true,
          201,
        );
      }
      if (href === `/api/agent/bot-groups/${group.id}/stop` && init?.method === "POST") {
        return reply({ stopped: 1, group, messages: [] });
      }
      return reply({ error: "Not found" }, false, 404);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  executed.length = 0;
});

test("bot group commands have model-facing descriptions", () => {
  for (const { meta } of commands.values()) expect(meta.description.length).toBeGreaterThan(20);
});

test("list, create, open, update, send (with explicit revision), stop and delete work", async () => {
  stubApi();

  const listed = await commands.get("ide.agent.botGroups.list").run();
  expect(listed.groups).toHaveLength(1);
  expect(listed.groups[0].availableHere).toBe(true);

  const created = await commands.get("ide.agent.botGroup.create").run({
    name: "Ревью",
    members: ["bot-000000000001"],
  });
  expect(created).toMatchObject({ name: "Ревью", projectId: "p1" });

  await commands.get("ide.agent.botGroup.open").run({ group: group.id });
  expect(executed[0]).toEqual([
    "ide.workbench.botGroup.open",
    { groupId: group.id, title: group.name },
    { scope: "editor:p1" },
  ]);

  const updated = await commands
    .get("ide.agent.botGroup.update")
    .run({ group: group.id, name: "Новое имя" });
  expect(updated.name).toBe("Новое имя");

  const content = [
    { type: "text", text: "@everyone привет " },
    { type: "file", path: "README.md" },
  ];
  const msg = await commands.get("ide.agent.botGroup.send").run({
    group: group.id,
    text: "@everyone привет @README.md",
    content,
    revision: 2,
    messageId: "req-1",
  });
  expect(msg.id).toBe("req-1");
  expect(sentPayload).toEqual({
    text: "@everyone привет @README.md",
    content,
    revision: 2,
    messageId: "req-1",
  });

  const stop = await commands.get("ide.agent.botGroup.stop").run({ group: group.id, turnId: "t1" });
  expect(stop.stopped).toBe(1);

  const deleted = await commands.get("ide.agent.botGroup.delete").run({ group: group.id });
  expect(deleted).toEqual({ deleted: group.id });
});
