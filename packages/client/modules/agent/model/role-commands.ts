import { previewAgentRouterApi } from "../../agent-routers/index.ts";
import { getCurrentInstance } from "vue";
import { newId } from "../../../common/utilities/new-id.ts";
import { commandArgs } from "../../../common/utilities/commands.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import {
  applyAgentRoles,
  createChatRole,
  focusedRoleId,
  loadChatRoles,
  projectRoleSection,
  removeChatRole,
  roleSection,
  writeChatRole,
} from "../../agent-roles/index.ts";
import { roleParam } from "../../agent-core/index.ts";
import { useIdeCommands } from "../../ide/index.ts";
import { snapshotOfRole } from "@ai-projector/core/modules/agent-role/index.ts";
import type { AgentRole } from "@ai-projector/core/modules/agent-role/index.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";
import { appSettingsSection } from "../../settings/index.ts";
import { projectSettingsSection } from "../../catalog/index.ts";

/** The part of the IDE command service a role launch needs: opening the chat tab. */
interface RoleCommands {
  executeCommand(id: string, args?: unknown, options?: { scope?: string }): Promise<unknown>;
}

/**
 * Roles are opened from the workspace, not from a chat: the command survives tabs and knows how
 * to turn a role into the chat tab of its agent with a snapshot of the settings.
 */
export function registerRoleCommands(
  register: RegisterCommand,
  projectId: string,
  api: RoleCommands | undefined = getCurrentInstance() ? useIdeCommands().api : undefined,
): void {
  register(
    "ide.agent.roles.chat.list",
    "Роли агентов для чата",
    async () => {
      const roles = await loadChatRoles(projectId);
      return {
        roles: roles.map((role) => ({
          id: role.id,
          name: role.name,
          displayName: role.displayName,
          avatar: role.avatar,
          description: role.description,
          agent: role.agent,
          routerId: role.routerId,
          selection: role.selection,
          prompt: role.prompt,
          template: role.template,
          skills: role.skills,
          mcp: role.mcp,
          inherited: role.inherited,
          source: role.source,
        })),
      };
    },
    () => true,
    undefined,
    {
      description:
        "Возвращает chat-роли, которые можно открыть командой ide.agent.role.open или править ide.agent.role.edit: id, название, агент, настройки и source (global или project). Служебные роли (Доктор, Lens, Судья, Listener) сюда не входят — они не открывают чат.",
    },
  );
  register(
    "ide.agent.roles.create",
    "Создать chat-роль",
    async (args) => {
      const input = commandArgs(args);
      if (typeof input.name !== "string" || !input.name.trim())
        throw new Error("name: название роли");
      if (typeof input.agent !== "string" || !input.agent) throw new Error("agent: id агента");
      const value: Partial<AgentRole> = {
        name: input.name,
        agent: input.agent,
        selection:
          input.selection && typeof input.selection === "object" && !Array.isArray(input.selection)
            ? (input.selection as AgentRole["selection"])
            : {},
      };
      for (const key of [
        "displayName",
        "avatar",
        "description",
        "routerId",
        "permissionMode",
        "isolate",
        "prompt",
        "template",
        "skills",
        "mcp",
      ] as const)
        if (input[key] !== undefined) (value as Record<string, unknown>)[key] = input[key];
      const data = await createChatRole(value);
      applyAgentRoles(data);
      if (!data.created) throw new Error("Сервер не вернул созданную роль");
      return data.created;
    },
    () => true,
    undefined,
    {
      description:
        "Создаёт глобальную chat-роль по явной просьбе пользователя. Обязательны name и agent (например projector, claude-code, codex). Без routerId роль использует фиксированного агента. selection, prompt, skills и mcp необязательны. Возвращает созданную роль для ide.agent.bot.create.",
      arguments: {
        name: "Название роли",
        agent: "ID агента",
        routerId: "ID роутера; не передавайте для фиксированного агента",
        selection: "Объект control id → value",
        prompt: "Дополнительные инструкции",
        skills: "Массив имён навыков",
        mcp: "Массив имён MCP-серверов",
      },
    },
  );
  register(
    "ide.agent.roles.save",
    "Сохранить глобальную chat-роль",
    async (args) => {
      const input = commandArgs(args);
      const id = input.role;
      if (typeof id !== "string" || !id) throw new Error("role: id chat-роли");
      const known = (await loadChatRoles(projectId)).find(
        (role) => role.id === id && role.source === "global",
      );
      if (!known) throw new Error(`Глобальная chat-роль не найдена: ${id}`);
      const value: Partial<AgentRole> = { ...known };
      for (const key of [
        "name",
        "displayName",
        "avatar",
        "description",
        "agent",
        "routerId",
        "selection",
        "permissionMode",
        "isolate",
        "prompt",
        "template",
        "skills",
        "mcp",
      ] as const) {
        if (input[key] === undefined) continue;
        if ((key === "routerId" || key === "avatar") && input[key] === null) delete value[key];
        else (value as Record<string, unknown>)[key] = input[key];
      }
      const data = await writeChatRole(id, value);
      applyAgentRoles(data);
      return data.roles.find((role) => role.id === id);
    },
    () => true,
    undefined,
    {
      description:
        "Обновляет поля глобальной chat-роли. Непереданные поля сохраняются; routerId: null отключает роутер. Уже открытые чаты и боты сохраняют прежний снимок. Проектные роли меняются командами ide.agent.projectRoles.*.",
      arguments: {
        role: "ID глобальной chat-роли",
        name: "Новое название",
        agent: "ID агента",
        routerId: "ID роутера или null",
        selection: "Объект control id → value",
        prompt: "Дополнительные инструкции",
      },
    },
  );
  register(
    "ide.agent.roles.delete",
    "Удалить глобальную chat-роль",
    async (args) => {
      const id = commandArgs(args).role;
      if (typeof id !== "string" || !id) throw new Error("role: id chat-роли");
      const known = (await loadChatRoles(projectId)).find(
        (role) => role.id === id && role.source === "global",
      );
      if (!known) throw new Error(`Глобальная chat-роль не найдена: ${id}`);
      applyAgentRoles(await removeChatRole(id));
      return { role: id, deleted: true };
    },
    () => true,
    undefined,
    {
      description:
        "Удаляет глобальную chat-роль только по явной просьбе пользователя. Открытые чаты и боты сохраняют снимок роли.",
      arguments: { role: "ID глобальной chat-роли" },
    },
  );
  register(
    "ide.agent.role.open",
    "Открыть чат с ролью",
    async (args) => {
      const id = commandArgs(args).role;
      if (typeof id !== "string" || !id) throw new Error("role: id chat-роли");
      const roles = await loadChatRoles(projectId);
      const role = roles.find((item) => item.id === id);
      if (!role) throw new Error(`Неизвестная chat-роль: ${id}`);
      // Bind once before picking the tab: an external session must stay on its own backend.
      let backend = role.agent;
      const snapshot = snapshotOfRole(role);
      if (role.routerId) {
        const { decision } = await previewAgentRouterApi({
          id: role.routerId,
          projectId,
          roleId: role.id,
          message: "",
        });
        backend = decision.chosen.backend;
        snapshot.selection = decision.chosen.selection;
        delete snapshot.routerId;
      }
      const agent = clientAgentByBackend(backend);
      if (!agent) throw new Error(`Агент недоступен: ${backend}`);
      if (!api) throw new Error("Роли открываются только в рабочей области проекта");
      const tab = agent.builtin ? "agent" : agent.program;
      const chatId = newId();
      const command = `ide.workbench.${tab}.open`;
      await api.executeCommand(
        command,
        {
          chatId,
          role: roleParam(snapshot),
        },
        { scope: `editor:${projectId}` },
      );
      return {
        role: role.id,
        name: role.name,
        agent: backend,
        chatId,
        command,
      };
    },
    () => true,
    undefined,
    {
      description:
        "Открывает новый чат с chat-ролью: агент роли, её модель и настройки применяются к новому разговору и сохраняются в его истории. Правка роли позже не меняет уже открытый чат. Идентификаторы ролей даёт ide.agent.roles.chat.list.",
      arguments: { role: "id chat-роли из ide.agent.roles.chat.list" },
    },
  );
  register(
    "ide.agent.role.edit",
    "Редактировать роль",
    async (args) => {
      const id = commandArgs(args).role;
      if (typeof id !== "string" || !id) throw new Error("role: id chat-роли");
      const roles = await loadChatRoles(projectId);
      const role = roles.find((item) => item.id === id);
      if (!role) throw new Error(`Неизвестная chat-роль: ${id}`);
      if (!api) throw new Error("Роли открываются только в рабочей области проекта");
      focusedRoleId.value = role.id;
      if (role.source === "project") {
        projectSettingsSection.value = projectRoleSection(role.id);
        await api.executeCommand("ide.workbench.project.settings.open", undefined, {
          scope: `editor:${projectId}`,
        });
      } else {
        appSettingsSection.value = roleSection(role.id);
        await api.executeCommand("ide.workbench.settings.open", undefined, {
          scope: `editor:${projectId}`,
        });
      }
      return {
        role: role.id,
        name: role.name,
        source: role.source,
        command:
          role.source === "project"
            ? "ide.workbench.project.settings.open"
            : "ide.workbench.settings.open",
      };
    },
    () => true,
    undefined,
    {
      description:
        "Открывает редактор chat-роли: глобальная роль — раздел «Роли агентов» в настройках Projector, роль проекта — раздел «Роли проекта» в настройках проекта. Правка не меняет уже открытые чаты. Идентификаторы даёт ide.agent.roles.chat.list.",
      arguments: { role: "id chat-роли из ide.agent.roles.chat.list" },
    },
  );
}
