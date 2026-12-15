import { afterEach, expect, test, vi } from "vite-plus/test";
import { registerBuiltinClientAgents } from "../app/agents.ts";
import { registerRoleCommands } from "../modules/agent/model/role-commands.ts";
import { focusedRoleId } from "../modules/agent-roles/index.ts";
import { projectSettingsSection } from "../modules/catalog/index.ts";
import { appSettingsSection } from "../modules/settings/index.ts";

registerBuiltinClientAgents();

const commands = new Map();
const opened = [];
registerRoleCommands(
  (id, _title, run, _enabled, _requires, meta) => commands.set(id, { run, meta }),
  "p1",
  { executeCommand: async (...args) => opened.push(args) },
);

const reply = (body, ok = true) => ({ ok, json: async () => body });
const globalRole = {
  id: "role-g",
  name: "Reviewer",
  kind: "chat",
  agent: "projector",
  selection: {},
  inherited: false,
};
const projectRole = {
  id: "role-p",
  name: "Project reviewer",
  kind: "chat",
  agent: "projector",
  selection: {},
  inherited: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
  opened.length = 0;
  focusedRoleId.value = "";
  appSettingsSection.value = "interface";
  projectSettingsSection.value = "general";
});

function stubRoles({ global = [globalRole], project = [], trusted = false } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      const href = String(url);
      if (href === "/api/agent/roles" && init?.method === "POST") {
        const input = JSON.parse(init.body).role;
        const created = { ...globalRole, ...input, id: "role-new", kind: "chat", inherited: false };
        return reply({ roles: [created], file: "/tmp/r.json", created });
      }
      if (href === "/api/agent/roles/role-g" && init?.method === "PUT") {
        const input = JSON.parse(init.body).role;
        const saved = { ...globalRole, ...input, inherited: false };
        return reply({ roles: [saved], file: "/tmp/r.json" });
      }
      if (href === "/api/agent/roles/role-g" && init?.method === "DELETE")
        return reply({ roles: [], file: "/tmp/r.json" });
      if (href.startsWith("/api/agent/roles")) return reply({ roles: global, file: "/tmp/r.json" });
      if (href.includes("/api/agent/project-roles"))
        return reply({
          projectId: "p1",
          path: "/p",
          file: "/p/.projector/roles.json",
          exists: project.length > 0,
          trusted,
          roles: project,
        });
      return reply({}, false);
    }),
  );
}

test("the role commands are registered with descriptions for the agent", () => {
  for (const { meta } of commands.values()) expect(meta.description.length).toBeGreaterThan(20);
});

test("create is available in the project catalog and creates a fixed-agent role", async () => {
  stubRoles();
  expect(commands.has("ide.agent.roles.create")).toBe(true);
  const created = await commands
    .get("ide.agent.roles.create")
    .run({ name: "Projector only", agent: "projector" });
  expect(created).toMatchObject({
    id: "role-new",
    name: "Projector only",
    agent: "projector",
    selection: {},
  });
  expect(created.routerId).toBeUndefined();
});

test("save can detach a router and delete removes a global role", async () => {
  stubRoles();
  const saved = await commands
    .get("ide.agent.roles.save")
    .run({ role: "role-g", routerId: null, prompt: "Review the diff" });
  expect(saved).toMatchObject({ id: "role-g", prompt: "Review the diff" });
  expect(saved.routerId).toBeUndefined();
  expect(await commands.get("ide.agent.roles.delete").run({ role: "role-g" })).toEqual({
    role: "role-g",
    deleted: true,
  });
});

test("edit opens Projector settings for a global chat role", async () => {
  stubRoles();
  const result = await commands.get("ide.agent.role.edit").run({ role: "role-g" });
  expect(result).toMatchObject({ role: "role-g", source: "global" });
  expect(appSettingsSection.value).toBe("agent-role:role-g");
  expect(focusedRoleId.value).toBe("role-g");
  expect(opened).toEqual([["ide.workbench.settings.open", undefined, { scope: "editor:p1" }]]);
});

test("edit opens project settings for a trusted project role", async () => {
  stubRoles({ project: [projectRole], trusted: true });
  const result = await commands.get("ide.agent.role.edit").run({ role: "role-p" });
  expect(result).toMatchObject({ role: "role-p", source: "project" });
  expect(projectSettingsSection.value).toBe("project-role:role-p");
  expect(focusedRoleId.value).toBe("role-p");
  expect(opened).toEqual([
    ["ide.workbench.project.settings.open", undefined, { scope: "editor:p1" }],
  ]);
});

test("chat.list marks a trusted project role as project", async () => {
  stubRoles({ project: [projectRole], trusted: true });
  const listed = await commands.get("ide.agent.roles.chat.list").run();
  expect(listed.roles).toEqual([
    expect.objectContaining({ id: "role-g", source: "global" }),
    expect.objectContaining({ id: "role-p", source: "project" }),
  ]);
});

test("edit rejects an unknown role", async () => {
  stubRoles();
  await expect(commands.get("ide.agent.role.edit").run({ role: "missing" })).rejects.toThrow(
    /Неизвестная chat-роль/,
  );
  expect(opened).toEqual([]);
});

test("open does not pin the tab title so the chat can rename it", async () => {
  stubRoles();
  await commands.get("ide.agent.role.open").run({ role: globalRole.id });
  expect(opened[0][0]).toBe("ide.workbench.agent.open");
  expect(opened[0][1].title).toBeUndefined();
  expect(JSON.parse(opened[0][1].role).name).toBe("Reviewer");
});

test("a cascade opens the chosen backend tab with a fixed role snapshot", async () => {
  stubRoles({
    global: [{ ...globalRole, routerId: "router-smart", selection: { provider: "old:model" } }],
  });
  const roles = globalThis.fetch;
  vi.stubGlobal("fetch", async (url, init) => {
    if (url === "/api/agent/routers")
      return reply({ routers: [{ id: "router-smart", strategy: "pace" }] });
    if (url === "/api/agent/routers/router-smart/preview") {
      expect(JSON.parse(init.body).projectId).toBe("p1");
      return reply({ decision: { chosen: { backend: "codex", selection: { model: "chosen" } } } });
    }
    return roles(url, init);
  });
  const result = await commands.get("ide.agent.role.open").run({ role: globalRole.id });
  expect(result.agent).toBe("codex");
  expect(opened[0][1].title).toBeUndefined();
  const snapshot = JSON.parse(opened[0][1].role);
  expect(snapshot.routerId).toBeUndefined();
  expect(snapshot.selection).toEqual({ model: "chosen" });
});
