import {
  groupAllowsProject,
  type BotGroupReplyMode,
} from "@ai-projector/core/modules/agent-bot/index.ts";
import { commandArgs } from "../../../common/utilities/commands.ts";
import {
  applyBotGroups,
  createBotGroup,
  deleteBotGroup,
  loadBotGroups,
  notifyBotGroupChanged,
  sendBotGroupMessage,
  stopBotGroup,
  updateBotGroup,
} from "../../agent-bots/index.ts";
import type { RegisterCommand } from "../../agent-core/index.ts";

interface GroupCommandApi {
  executeCommand(id: string, args?: unknown, options?: { scope?: string }): Promise<unknown>;
}

export function registerBotGroupCommands(
  register: RegisterCommand,
  projectId: string,
  api?: GroupCommandApi,
): void {
  const find = async (value: unknown) => {
    const id = commandArgs(value).group;
    if (typeof id !== "string" || !id) throw new Error("group: id общего чата");
    const group = (await loadBotGroups(true)).find((item) => item.id === id);
    if (!group) throw new Error(`Общий чат не найден: ${id}`);
    return group;
  };

  register(
    "ide.agent.botGroups.list",
    "Общие чаты ботов",
    async () => ({
      groups: (await loadBotGroups(true)).map((group) => ({
        ...group,
        availableHere: groupAllowsProject(group, projectId),
      })),
    }),
    () => true,
    undefined,
    {
      description:
        "Возвращает список общих чатов (комнат с несколькими ботами): id, название, участников, режим ответа и признак availableHere.",
    },
  );

  register(
    "ide.agent.botGroup.create",
    "Создать общий чат ботов",
    async (args) => {
      const input = commandArgs(args);
      if (typeof input.name !== "string" || !input.name.trim()) {
        throw new Error("name: название общего чата");
      }
      const rawMembers = input.members ?? input.memberBotIds;
      if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
        throw new Error("members: массив id ботов из ide.agent.bots.list");
      }
      const memberBotIds = rawMembers.filter((item): item is string => typeof item === "string");
      const isGlobal = input.global === true || input.projectId === "";
      const targetProject = isGlobal
        ? undefined
        : typeof input.projectId === "string" && input.projectId
          ? input.projectId
          : projectId;
      const replyMode =
        input.replyMode !== undefined ? (input.replyMode as BotGroupReplyMode) : undefined;
      const data = await createBotGroup({
        name: input.name.trim(),
        ...(targetProject ? { projectId: targetProject } : {}),
        memberBotIds,
        ...(replyMode ? { replyMode } : {}),
      });
      applyBotGroups(data.groups);
      notifyBotGroupChanged(data.group.id);
      return data.group;
    },
    () => true,
    undefined,
    {
      description:
        "Создаёт общий чат (комнату) с несколькими ботами. После создания откройте его командой ide.agent.botGroup.open.",
      arguments: {
        name: "Название общего чата",
        members: "Массив id ботов из ide.agent.bots.list",
        replyMode: "Режим ответа без @упоминания: { kind: 'mentions' | 'all' | 'bot', botId? }",
        projectId: "ID проекта; по умолчанию текущий",
        global: "true — универсальный общий чат без привязки к проекту",
      },
    },
  );

  register(
    "ide.agent.botGroup.open",
    "Открыть общий чат ботов",
    async (args) => {
      const group = await find(args);
      if (group.projectId && group.projectId !== projectId) {
        throw new Error("Общий чат принадлежит другому проекту");
      }
      if (!api) throw new Error("Общие чаты открываются только в рабочей области проекта");
      await api.executeCommand(
        "ide.workbench.botGroup.open",
        { groupId: group.id, title: group.name },
        { scope: `editor:${projectId}` },
      );
      return { group: group.id, name: group.name };
    },
    () => true,
    undefined,
    {
      description: "Открывает или фокусирует вкладку общего чата ботов в текущем проекте.",
      arguments: { group: "ID общего чата из ide.agent.botGroups.list" },
    },
  );

  register(
    "ide.agent.botGroup.update",
    "Обновить общий чат ботов",
    async (args) => {
      const group = await find(args);
      const input = commandArgs(args);
      const rawMembers = input.members ?? input.memberBotIds;
      const memberBotIds = Array.isArray(rawMembers)
        ? rawMembers.filter((item): item is string => typeof item === "string")
        : undefined;
      const replyMode =
        input.replyMode !== undefined ? (input.replyMode as BotGroupReplyMode) : undefined;
      const data = await updateBotGroup(group.id, {
        ...(typeof input.name === "string" ? { name: input.name } : {}),
        ...(memberBotIds ? { memberBotIds } : {}),
        ...(replyMode ? { replyMode } : {}),
      });
      applyBotGroups(data.groups);
      notifyBotGroupChanged(data.group.id);
      return data.group;
    },
    () => true,
    undefined,
    {
      description: "Меняет название, состав участников или режим ответа общего чата ботов.",
      arguments: {
        group: "ID общего чата",
        name: "Новое название",
        members: "Новый массив id ботов",
        replyMode: "Режим ответа { kind: 'mentions' | 'all' | 'bot', botId? }",
      },
    },
  );

  register(
    "ide.agent.botGroup.delete",
    "Удалить общий чат ботов",
    async (args) => {
      const group = await find(args);
      const data = await deleteBotGroup(group.id);
      applyBotGroups(data.groups);
      notifyBotGroupChanged(group.id);
      return { deleted: group.id };
    },
    () => true,
    undefined,
    {
      description: "Удаляет общий чат и историю комнаты; сами боты и их Home Chat сохраняются.",
      arguments: { group: "ID общего чата" },
    },
  );

  register(
    "ide.agent.botGroup.send",
    "Отправить сообщение в общий чат ботов",
    async (args) => {
      const group = await find(args);
      const input = commandArgs(args);
      const text = input.text;
      if (typeof text !== "string" || !text.trim()) throw new Error("text: текст сообщения");
      const revision = typeof input.revision === "number" ? input.revision : group.revision;
      const messageId =
        typeof input.messageId === "string" && input.messageId ? input.messageId : undefined;
      const { message } = await sendBotGroupMessage(group.id, {
        text,
        content: Array.isArray(input.content) ? input.content : undefined,
        revision,
        ...(messageId ? { messageId } : {}),
      });
      notifyBotGroupChanged(group.id);
      return message;
    },
    () => true,
    undefined,
    {
      description:
        "Отправляет сообщение в общий чат ботов. Поддерживает @ИмяБота и @everyone; адресаты запускаются параллельно.",
      arguments: {
        group: "ID общего чата",
        text: "Текст сообщения",
        content: "Опциональные части сообщения с файлами и изображениями",
        revision: "Опциональная ревизия комнаты для проверки актуальности состава",
        messageId: "Опциональный ключ идемпотентности сообщения",
      },
    },
  );

  register(
    "ide.agent.botGroup.stop",
    "Остановить ответы в общем чате ботов",
    async (args) => {
      const group = await find(args);
      const turnId = commandArgs(args).turnId;
      const result = await stopBotGroup(group.id, typeof turnId === "string" ? turnId : undefined);
      notifyBotGroupChanged(group.id);
      return result;
    },
    () => true,
    undefined,
    {
      description: "Останавливает выполняющиеся ответы ботов в общем чате (все или один turnId).",
      arguments: { group: "ID общего чата", turnId: "Опциональный id конкретного ответа" },
    },
  );
}
