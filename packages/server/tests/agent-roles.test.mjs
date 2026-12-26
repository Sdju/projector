import "../../../tests/helpers/builtins.mjs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  normalizeAgentRole,
  normalizeRoleSelection,
  resolveRoleSelection,
  serviceRoleInheritsModel,
  snapshotOfRole,
  SERVICE_ROLE_IDS,
} from "../../core/modules/agent-role/index.ts";
import {
  createChatRole,
  globalChatRoleByName,
  deleteChatRole,
  readAgentRole,
  reorderChatRoles,
  resetServiceRole,
  roleContext,
  rolePromptText,
  roleSettings,
  rolesFile,
  saveChatRole,
  saveServiceRole,
  serviceRoleSelection,
} from "../modules/agent-roles/index.ts";
import { readChatRole } from "../modules/agent/role-store.ts";
import { writeAgentHistory } from "../modules/agent/history.ts";
import { closeHistoryStore } from "../modules/agent/history-store.ts";
import { readRecentChats } from "../modules/agent/recent-chats.ts";
import { createState } from "../../client/modules/agent-core/model/chat-state.ts";
import { applyRoleSnapshot } from "../../client/modules/agent-core/model/role-apply.ts";
import {
  chatTabLabel,
  roleFromParam,
  roleParam,
} from "../../client/modules/agent-core/lib/chat-tab.ts";

let directory;
let previous;

beforeEach(async () => {
  previous = process.env.XDG_DATA_HOME;
  directory = await mkdtemp(join(tmpdir(), "projector-roles-"));
  process.env.XDG_DATA_HOME = directory;
});

afterEach(async () => {
  closeHistoryStore();
  if (previous === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = previous;
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const roleOf = (settings, id) => settings.roles.find((role) => role.id === id);

describe("agent roles", () => {
  it("resolves only unambiguous global chat role names for workflows", async () => {
    await expect(globalChatRoleByName("Junior")).rejects.toThrow("Создайте");
    const input = { name: "Junior", agent: "projector", selection: {} };
    const { created } = await createChatRole(input);
    expect(await globalChatRoleByName("Junior")).toEqual(created);
    await createChatRole(input);
    await expect(globalChatRoleByName("Junior")).rejects.toThrow("Несколько");
  });

  it("starts with the built-in service roles inheriting their model", async () => {
    const settings = await roleSettings();
    expect(settings.roles.map((role) => role.id)).toEqual([...SERVICE_ROLE_IDS]);
    expect(settings.roles.map((role) => role.name)).toEqual([
      "Доктор",
      "Lens",
      "Судья",
      "Listener",
      "Сообщение коммита",
    ]);
    expect(
      settings.roles.every(
        (role) =>
          role.kind === "service" &&
          role.agent === "projector" &&
          role.builtin === true &&
          role.inherited === true &&
          Object.keys(role.selection).length === 0,
      ),
    ).toBe(true);
    expect(settings.file).toBe(rolesFile());
  });

  it("stores one role's model and returns it to the chat when cleared", async () => {
    const saved = await saveServiceRole("lens", { provider: "test:lens-model" });
    expect(roleOf(saved, "lens")).toMatchObject({
      selection: { provider: "test:lens-model" },
      inherited: false,
    });
    expect(roleOf(saved, "doctor").inherited).toBe(true);
    const stored = JSON.parse(await readFile(rolesFile(), "utf8"));
    expect(stored.builtins.lens.selection.provider).toBe("test:lens-model");

    const cleared = await saveServiceRole("lens", { provider: "" });
    expect(roleOf(cleared, "lens").inherited).toBe(true);
    const after = JSON.parse(await readFile(rolesFile(), "utf8"));
    expect(after.builtins.lens).toBeUndefined();
  });

  it("resets a role to the chat's model", async () => {
    await saveServiceRole("judge", { provider: "test:judge-model" });
    const reset = await resetServiceRole("judge");
    expect(roleOf(reset, "judge").inherited).toBe(true);
    expect(roleOf(reset, "judge").selection).toEqual({});
  });

  it("writes two roles without losing either change", async () => {
    await Promise.all([
      saveServiceRole("doctor", { provider: "test:doctor-model" }),
      saveServiceRole("lens", { provider: "test:lens-model" }),
    ]);
    const settings = await roleSettings();
    expect(roleOf(settings, "doctor").selection.provider).toBe("test:doctor-model");
    expect(roleOf(settings, "lens").selection.provider).toBe("test:lens-model");
  });

  it("rejects unknown roles and survives a broken file", async () => {
    await expect(saveServiceRole("reviewer", { provider: "x" })).rejects.toThrow("Неизвестная");
    await expect(resetServiceRole("reviewer")).rejects.toThrow("Неизвестная");

    await mkdir(join(directory, "projector", "agent"), { recursive: true });
    await writeFile(rolesFile(), "{ broken", "utf8");
    const settings = await roleSettings();
    expect(settings.roles.every((role) => role.kind === "service" && role.inherited)).toBe(true);
  });

  it("creates, updates and deletes a chat role", async () => {
    const created = await createChatRole({
      name: "Ревьюер",
      description: "Проверяет изменения",
      agent: "claude-code",
      selection: { model: "claude" },
      prompt: "Сначала читай diff.",
      template: true,
      skills: ["review"],
      mcp: ["github"],
    });
    const role = created.created;
    expect(role).toMatchObject({
      kind: "chat",
      name: "Ревьюер",
      agent: "claude-code",
      selection: { model: "claude" },
      prompt: "Сначала читай diff.",
      template: true,
      skills: ["review"],
      mcp: ["github"],
      inherited: false,
    });
    expect(role.id).toMatch(/^role-[0-9a-f]{8}$/);
    expect((await roleSettings()).roles.map((item) => item.id)).toContain(role.id);

    const saved = await saveChatRole(role.id, {
      name: "Старший ревьюер",
      description: "Проверяет особенно внимательно",
      agent: "claude-code",
      selection: { model: "claude-opus" },
      skills: [],
      mcp: [],
    });
    expect(saved.roles.find((item) => item.id === role.id)).toMatchObject({
      name: "Старший ревьюер",
      selection: { model: "claude-opus" },
      skills: [],
      mcp: [],
    });
    expect(saved.roles.find((item) => item.id === role.id)?.prompt).toBeUndefined();
    expect(saved.roles.find((item) => item.id === role.id)?.template).toBeUndefined();
    expect(await readAgentRole(role.id)).toMatchObject({ name: "Старший ревьюер" });

    const removed = await deleteChatRole(role.id);
    expect(removed.roles.some((item) => item.id === role.id)).toBe(false);
    expect(await readAgentRole(role.id)).toBeUndefined();
  });

  it("reorders chat roles and ignores service ids", async () => {
    const first = (await createChatRole({ name: "Первая", agent: "projector", selection: {} }))
      .created;
    const second = (await createChatRole({ name: "Вторая", agent: "projector", selection: {} }))
      .created;
    const chatIds = (settings) =>
      settings.roles.filter((role) => role.kind === "chat").map((role) => role.id);
    expect(chatIds(await roleSettings())).toEqual([first.id, second.id]);

    const moved = await reorderChatRoles([second.id, "doctor", first.id]);
    expect(chatIds(moved)).toEqual([second.id, first.id]);
    expect(moved.roles.filter((role) => role.kind === "service").map((role) => role.id)).toEqual([
      ...SERVICE_ROLE_IDS,
    ]);
    const stored = JSON.parse(await readFile(rolesFile(), "utf8"));
    expect(stored.roles.map((role) => role.id)).toEqual([second.id, first.id]);

    const same = await reorderChatRoles([second.id, first.id]);
    expect(chatIds(same)).toEqual([second.id, first.id]);
  });

  it("does not let chat-role changes touch the service roles", async () => {
    await expect(
      saveChatRole("doctor", { name: "Доктор", agent: "projector", selection: {} }),
    ).rejects.toThrow("Служебная");
    await expect(deleteChatRole("doctor")).rejects.toThrow("нельзя удалить");
  });

  it("keeps a chat role snapshot with the chat history", async () => {
    const snapshot = {
      roleId: "role-a1b2c3d4",
      name: "Ревьюер",
      selection: { model: "claude" },
      permissionMode: "default",
      prompt: "Ищи регрессии.",
      template: true,
      skills: ["review"],
      mcp: ["github"],
    };
    await writeAgentHistory("chat-role", [], undefined, undefined, undefined, snapshot);
    expect(readChatRole("chat-role")).toEqual(snapshot);
    // A write without the field keeps the snapshot; null removes it.
    await writeAgentHistory("chat-role", []);
    expect(readChatRole("chat-role")).toEqual(snapshot);
    await writeAgentHistory("chat-role", [], undefined, undefined, undefined, null);
    expect(readChatRole("chat-role")).toBeUndefined();
  });

  it("returns the snapshot in the project's recent chats", async () => {
    const snapshot = {
      roleId: "role-a1b2c3d4",
      name: "Ревьюер",
      selection: { provider: "test:model" },
    };
    await writeAgentHistory(
      "projector:p:role-chat",
      [{ id: "u1", role: "user", text: "Привет", tools: [] }],
      { project: "p", backend: "projector" },
      undefined,
      undefined,
      snapshot,
    );
    expect(readRecentChats("p")[0]).toMatchObject({
      chat: "projector:p:role-chat",
      role: snapshot,
    });
  });

  it("applies a role snapshot once, unless history forces another", () => {
    const state = createState();
    const first = {
      roleId: "role-a1b2c3d4",
      name: "Ревьюер",
      selection: { model: "claude" },
      permissionMode: "auto",
    };
    applyRoleSnapshot(state, first);
    expect(state.roleSnapshot).toEqual(first);
    expect(state.selection).toEqual({ model: "claude", "permission-mode": "auto" });
    expect(state.permissionMode).toBe("auto");

    applyRoleSnapshot(state, {
      roleId: "role-b1b2c3d4",
      name: "Другой",
      selection: { model: "other" },
    });
    expect(state.roleSnapshot).toEqual(first);

    applyRoleSnapshot(
      state,
      { roleId: "role-b1b2c3d4", name: "Другой", selection: { model: "other" } },
      true,
    );
    expect(state.roleSnapshot).toMatchObject({ name: "Другой", selection: { model: "other" } });
  });

  it("round-trips a role snapshot through a tab parameter", () => {
    const snapshot = {
      roleId: "role-a1b2c3d4",
      name: "Ревьюер",
      selection: { model: "claude" },
      permissionMode: "default",
      prompt: "Ищи регрессии.",
      template: true,
      skills: [],
      mcp: ["github"],
    };
    expect(roleFromParam(roleParam(snapshot))).toEqual(snapshot);
    expect(roleFromParam("not json")).toBeUndefined();
    expect(roleFromParam({ ...snapshot })).toBeUndefined();
    expect(chatTabLabel({ title: "Ветка · вопрос", role: roleParam(snapshot) }, "Агент")).toBe(
      "Ветка · вопрос",
    );
    expect(chatTabLabel({ role: roleParam(snapshot) }, "Агент")).toBe("Ревьюер");
    expect(chatTabLabel({}, "Агент")).toBe("Агент");
  });

  it("keeps only usable selection values", () => {
    expect(
      normalizeRoleSelection({
        provider: " test:model ",
        empty: " ",
        wrong: 1,
        ["x".repeat(101)]: "value",
        long: "x".repeat(301),
      }),
    ).toEqual({ provider: "test:model" });
  });

  it("merges the role over the chat's fallback", async () => {
    await saveServiceRole("judge", { provider: "test:judge-model" });
    expect(
      await serviceRoleSelection("judge", { provider: "test:chat-model", thinking: "low" }),
    ).toEqual({ provider: "test:judge-model", thinking: "low" });
    expect(resolveRoleSelection({ selection: {} }, { provider: "chat" })).toEqual({
      provider: "chat",
    });
    expect(serviceRoleInheritsModel({ selection: {} })).toBe(true);
    expect(serviceRoleInheritsModel({ selection: { provider: "test:model" } })).toBe(false);
  });

  it("renders a templated role as the Projector system prompt", async () => {
    const { projectorSystem } = await import("../modules/agents/projector/projector-system.ts");
    const context = {
      projectWidgets: [],
      skills: [],
      mcp: { servers: [], problems: [], tools: {}, close: async () => {} },
      summary: "",
    };
    const options = { message: "привет", features: [] };
    const full = await projectorSystem(
      {
        ...options,
        role: {
          roleId: "r",
          name: "Ревьюер",
          selection: {},
          prompt: "{role}\n\n{system}",
          template: true,
        },
      },
      context,
    );
    expect(full).toContain("Роль «Ревьюер»");
    expect(full).toContain("Ты помощник Projector");

    const bare = await projectorSystem(
      {
        ...options,
        role: {
          roleId: "r",
          name: "Ревьюер",
          selection: {},
          prompt: "Только роль: {role}",
          template: true,
        },
      },
      context,
    );
    expect(bare).toBe("Только роль: Роль «Ревьюер»");
    expect(bare).not.toContain("Ты помощник Projector");
  });

  it("builds role context for external agents from its prompt and skills", async () => {
    await mkdir(join(directory, "projector", "agent", "skills", "review"), { recursive: true });
    await writeFile(
      join(directory, "projector", "agent", "skills", "review", "SKILL.md"),
      "---\ndescription: Проверка\n---\nЧитай diff.",
      "utf8",
    );
    const role = {
      roleId: "role-a1b2c3d4",
      name: "Ревьюер",
      selection: {},
      prompt: "Ищи регрессии.",
      skills: ["review", "missing"],
    };
    const context = await roleContext(role, "");
    expect(context).toContain("Роль «Ревьюер»");
    expect(context).toContain("Ищи регрессии.");
    expect(context.replaceAll("\\", "/")).toContain("skills/review/SKILL.md");
    expect(context).toContain("missing");
    expect(rolePromptText(role)).toContain("Ищи регрессии.");
    expect(rolePromptText({ name: "Пустая", selection: {} })).toBe("");
    expect(
      rolePromptText(
        { name: "Шаблон", template: true, prompt: "{system}|{widgets}|{unknown}" },
        { system: "S", widgets: "W" },
      ),
    ).toBe("S|W|{unknown}");
    const templated = await roleContext(
      {
        ...role,
        template: true,
        prompt: "Роль: {role}\n\n{skills}\n\nПроект: {project}",
      },
      "",
    );
    expect(templated).toContain("Роль «Ревьюер»");
    expect(templated.replaceAll("\\", "/")).toContain("skills/review/SKILL.md");
    expect(templated).toContain("missing");
    expect(templated).not.toContain("дополнительные инструкции");
    expect(await roleContext({ ...role, skills: [] })).toContain("отключены");
    expect(await roleContext({ roleId: "r", name: "Без навыков", selection: {} })).toBe("");
    const builtin = await roleContext(
      { roleId: "r", name: "Встроенный", selection: {}, skills: ["add-projects"] },
      "",
    );
    expect(builtin.replaceAll("\\", "/")).toContain("system-skills/add-projects/SKILL.md");

    const sharedProject = await mkdtemp(join(tmpdir(), "projector-role-agents-"));
    try {
      await mkdir(join(sharedProject, ".agents", "skills", "shared"), { recursive: true });
      await writeFile(
        join(sharedProject, ".agents", "skills", "shared", "SKILL.md"),
        "---\ndescription: Общий\n---\nЧитай файл.",
        "utf8",
      );
      await mkdir(join(sharedProject, ".agents", "skills", "folder-name"), { recursive: true });
      await writeFile(
        join(sharedProject, ".agents", "skills", "folder-name", "SKILL.md"),
        "---\nname: alias-skill\ndescription: Псевдоним\n---\nЧитай файл.",
        "utf8",
      );
      const shared = await roleContext(
        { roleId: "r", name: "Общий", selection: {}, skills: ["shared", "alias-skill"] },
        sharedProject,
      );
      expect(shared.replaceAll("\\", "/")).toContain(".agents/skills/shared/SKILL.md");
      expect(shared.replaceAll("\\", "/")).toContain(".agents/skills/folder-name/SKILL.md");
    } finally {
      await rm(sharedProject, { recursive: true, force: true });
    }
  });

  it("passes a role snapshot from the chat request to the backend", async () => {
    const { requestFrom } = await import("../modules/agent/index.ts");
    const role = {
      roleId: "role-a1b2c3d4",
      name: "Ревьюер",
      selection: { model: "claude" },
      prompt: "Ищи регрессии.",
      skills: ["review"],
      mcp: ["github"],
    };
    const { request } = await requestFrom({ message: "привет", role });
    expect(request.role).toEqual(role);
    expect((await requestFrom({ message: "привет" })).request.role).toBeUndefined();
  });

  it("validates a role contract for later chat roles", () => {
    expect(
      normalizeAgentRole({
        id: "reviewer",
        name: "Ревьюер",
        kind: "chat",
        agent: "claude-code",
        selection: { model: "claude" },
        permissionMode: "default",
        prompt: "  Проверяй края.  ",
        template: true,
        skills: [" review ", "review", ""],
        mcp: [],
      }),
    ).toMatchObject({
      id: "reviewer",
      name: "Ревьюер",
      kind: "chat",
      agent: "claude-code",
      selection: { model: "claude" },
      permissionMode: "default",
      prompt: "Проверяй края.",
      template: true,
      skills: ["review"],
      mcp: [],
    });
    const normalized = normalizeAgentRole({
      id: "reviewer",
      name: "Ревьюер",
      kind: "chat",
      agent: "claude-code",
      selection: { model: "claude" },
      prompt: "Проверяй края.",
      template: true,
      skills: ["review"],
      mcp: [],
    });
    expect(snapshotOfRole(normalized)).toEqual({
      roleId: "reviewer",
      name: "Ревьюер",
      selection: { model: "claude" },
      prompt: "Проверяй края.",
      template: true,
      skills: ["review"],
      mcp: [],
    });
    expect(
      normalizeAgentRole({
        id: "doctor",
        name: "Доктор",
        kind: "service",
        agent: "projector",
        template: true,
      })?.template,
    ).toBeUndefined();
    expect(
      normalizeAgentRole({
        id: "reviewer",
        name: "Ревьюер",
        kind: "chat",
        agent: "claude-code",
        builtin: true,
      })?.builtin,
    ).toBeUndefined();
    expect(
      normalizeAgentRole({
        id: "doctor",
        name: "Доктор",
        kind: "service",
        agent: "claude-code",
      }),
    ).toBeUndefined();
    expect(
      normalizeAgentRole({ id: "Bad id", name: "Плохо", kind: "chat", agent: "projector" }),
    ).toBeUndefined();
  });

  it("normalizes role displayName and avatar and preserves them in snapshots", async () => {
    const { normalizeRoleAvatar, roleDisplayName } =
      await import("@ai-projector/core/modules/agent-role/index.ts");
    expect(normalizeRoleAvatar({ kind: "emoji", value: "🦉", color: "violet" })).toEqual({
      kind: "emoji",
      value: "🦉",
      color: "violet",
    });
    expect(normalizeRoleAvatar({ kind: "icon", value: "sparkles", color: "blue" })).toEqual({
      kind: "icon",
      value: "sparkles",
      color: "blue",
    });
    expect(normalizeRoleAvatar({ kind: "image", value: "deadbeef12345678.png" })).toEqual({
      kind: "image",
      value: "deadbeef12345678.png",
    });
    expect(normalizeRoleAvatar({ kind: "image", value: "../secret.png" })).toBeUndefined();
    expect(normalizeRoleAvatar({ kind: "icon", value: "BAD ICON!" })).toBeUndefined();

    const normalized = normalizeAgentRole({
      id: "alice-role",
      name: "Ревьюер",
      displayName: "Алиса",
      avatar: { kind: "emoji", value: "🦉", color: "emerald" },
      kind: "chat",
      agent: "projector",
      selection: {},
    });
    expect(normalized?.displayName).toBe("Алиса");
    expect(normalized?.avatar).toEqual({ kind: "emoji", value: "🦉", color: "emerald" });
    expect(roleDisplayName(normalized)).toBe("Алиса");
    expect(snapshotOfRole(normalized)).toMatchObject({
      roleId: "alice-role",
      name: "Ревьюер",
      displayName: "Алиса",
      avatar: { kind: "emoji", value: "🦉", color: "emerald" },
    });
  });

  it("filters recent chats by roleId and none", async () => {
    await writeAgentHistory(
      "projector:role-filter:c1",
      [{ id: "u1", role: "user", text: "Чат роли А", tools: [] }],
      { project: "role-filter", backend: "projector" },
      undefined,
      undefined,
      { roleId: "role-aaaa1111", name: "Роль А", selection: {} },
    );
    await writeAgentHistory(
      "projector:role-filter:c2",
      [{ id: "u2", role: "user", text: "Обычный чат", tools: [] }],
      { project: "role-filter", backend: "projector" },
    );
    expect(readRecentChats("role-filter", undefined, 50, "role-aaaa1111")).toHaveLength(1);
    expect(readRecentChats("role-filter", undefined, 50, "role-aaaa1111")[0]?.chat).toBe(
      "projector:role-filter:c1",
    );
    expect(readRecentChats("role-filter", undefined, 50, "none")).toHaveLength(1);
    expect(readRecentChats("role-filter", undefined, 50, "none")[0]?.chat).toBe(
      "projector:role-filter:c2",
    );
  });
});
