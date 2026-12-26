import type { Ref } from "vue";
import {
  normalizeRoleAvatar,
  type AgentRole,
  type AgentRoleSelection,
  type AgentRoleView,
} from "@ai-projector/core/modules/agent-role/index.ts";
import { commandArgs, type CommandScope } from "../../ui/commands/index.ts";
import type { ListenerState } from "../api/roles.ts";
import type { AgentRoleSettings } from "../api/roles.ts";

export interface RoleSettingsCommands {
  scope: CommandScope;
}

/** What the role settings know: the catalog, drafts and the save/reset actions behind them. */
export interface RoleSettingsCommandsOptions {
  commands: RoleSettingsCommands;
  busy: Ref<string>;
  chatRoles: Ref<AgentRoleView[]>;
  listener: Ref<ListenerState | null>;
  loadRoles: () => Promise<AgentRoleSettings>;
  loadListener: () => Promise<unknown>;
  setService: (
    role: string,
    provider: string,
    prompt?: string,
    language?: string,
    routerId?: string,
  ) => Promise<unknown>;
  resetService: (role: string) => Promise<unknown>;
  createChat: () => Promise<unknown>;
  saveChat: (id: string, role: Partial<AgentRole>) => Promise<unknown>;
  removeChat: (id: string) => Promise<unknown>;
  reorderChat: (ids: string[]) => Promise<unknown>;
}

/** The `ide.agent.roles.*` commands of the settings page, hidden from the palette like the rest. */
export function registerRoleSettingsCommands(options: RoleSettingsCommandsOptions): void {
  const { commands, busy, chatRoles, listener } = options;
  commands.scope.registerCommand({
    id: "ide.agent.roles.list",
    palette: false,
    title: "Список ролей агентов",
    description:
      "Возвращает служебные роли (Доктор, Lens, Судья, Listener, Сообщение коммита) и chat-роли: id, название, агента, выбранные настройки и наследуется ли модель. У media-роли (Listener) поле media говорит, какие модели она берёт, а prompt — контекст распознавания. Служебные роли — внутренние вызовы без инструментов; chat-роль открывает обычный чат.",
    run: async () => {
      const data = await options.loadRoles();
      if (data.roles.some((role) => role.media) && !listener.value)
        await options.loadListener().catch(() => undefined);
      return {
        file: data.file,
        roles: data.roles.map((role) => ({
          id: role.id,
          name: role.name,
          displayName: role.displayName,
          avatar: role.avatar,
          description: role.description,
          kind: role.kind,
          agent: role.agent,
          routerId: role.routerId,
          selection: role.selection,
          media: role.media,
          prompt: role.prompt,
          language: role.language,
          template: role.template,
          skills: role.skills,
          mcp: role.mcp,
          inherited: role.inherited,
        })),
        listener: listener.value,
      };
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.roles.set",
    palette: false,
    title: "Настроить служебную роль",
    description:
      "Задаёт модель или роутер служебной роли Projector. provider — provider:model из настроек провайдеров, routerId — ID роутера (только для текстовых служебных ролей). Пустые provider и routerId возвращают модель по умолчанию. prompt задаёт контекст распознавания у listener или системный промпт у commit-message. При смене модели без prompt текст сохраняется. Пустой prompt у commit-message возвращает стандартный промпт.",
    arguments: {
      role: "string: id служебной роли из ide.agent.roles.list",
      provider: "string: provider:model из настроек провайдеров; пустая строка — автоматически",
      routerId: "string: ID роутера (вместо provider); пустая строка — без роутера",
      language:
        "string: язык диктовки listener (ru, en и т. д.), пустая строка для автоопределения",
      prompt: "string: контекст listener или системный промпт commit-message (необязательно)",
    },
    enabled: () => !busy.value,
    run: (value) => {
      const args = commandArgs(value);
      if (typeof args.role !== "string" || !args.role)
        throw new Error("role: id служебной роли из ide.agent.roles.list");
      const hasProvider = typeof args.provider === "string";
      const hasRouter = typeof args.routerId === "string";
      if (!hasProvider && !hasRouter)
        throw new Error("Укажите provider (provider:model или пустая строка) или routerId");
      if (args.provider !== undefined && !hasProvider)
        throw new Error("provider: строка provider:model или пустая строка");
      if (args.routerId !== undefined && !hasRouter)
        throw new Error("routerId: строка ID роутера или пустая строка");
      const prompt = typeof args.prompt === "string" ? args.prompt : undefined;
      if (args.language !== undefined && typeof args.language !== "string")
        throw new Error("language: ожидается код языка или пустая строка");
      return options.setService(
        args.role,
        hasProvider ? (args.provider as string) : "",
        prompt,
        args.language,
        hasRouter ? (args.routerId as string) : "",
      );
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.roles.reset",
    palette: false,
    title: "Сбросить настройки служебной роли",
    description:
      "Возвращает модели и промпт роли к значениям по умолчанию. Для commit-message это первая модель активного провайдера и стандартный промпт.",
    arguments: { role: "string: id служебной роли из ide.agent.roles.list" },
    enabled: () => !busy.value,
    run: (value) => {
      const args = commandArgs(value);
      if (typeof args.role !== "string" || !args.role)
        throw new Error("role: id служебной роли из ide.agent.roles.list");
      return options.resetService(args.role);
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.roles.create",
    palette: false,
    title: "Создать chat-роль",
    description:
      "Создаёт новую роль для чата с именем «Новая роль» и агентом Projector. Дальше её настройки меняет ide.agent.roles.save: название, агент и набор controls. Возвращает созданную роль.",
    run: () => options.createChat(),
  });
  commands.scope.registerCommand({
    id: "ide.agent.roles.save",
    palette: false,
    title: "Сохранить chat-роль",
    description:
      "Меняет название, описание, агента, выбранные настройки, промпт, шаблон контекста, навыки и MCP chat-роли. selection — объект control id → value; отсутствующее значение наследует умолчание агента. prompt добавляется к системному промпту; template: true превращает его в шаблон с {system}, {features}, {widgets}, {project}, {memory}, {skills}, {mcp}, {role} и {summary}. skills и mcp — имена, пустой массив выключает их. Не переданные поля сохраняются. Роль действует на новые чаты; уже начатые чаты сохраняют снимок.",
    arguments: {
      role: "string: id chat-роли",
      name: "string: название роли",
      agent: "string: id агента из каталога",
      routerId:
        "string|null: id роутера автовыбора агента и модели; null отвязывает роутер (необязательно)",
      displayName: "string: отображаемое имя в чате (необязательно)",
      avatar:
        "object: аватар { kind: 'emoji'|'icon'|'image', value, color? } или null для сброса (необязательно)",
      description: "string: описание (необязательно)",
      selection: "object: control id → value (необязательно)",
      prompt: "string: дополнительные инструкции роли (необязательно)",
      template: "boolean: промпт роли — шаблон контекста (необязательно)",
      skills: "array: имена навыков; пустой массив выключает (необязательно)",
      mcp: "array: имена MCP-серверов; пустой массив выключает (необязательно)",
    },
    enabled: () => !busy.value,
    run: (value) => {
      const args = commandArgs(value);
      if (typeof args.role !== "string" || !args.role) throw new Error("role: id chat-роли");
      if (typeof args.name !== "string" || !args.name.trim())
        throw new Error("name: название роли");
      if (typeof args.agent !== "string" || !args.agent) throw new Error("agent: id агента");
      const known = chatRoles.value.find((role) => role.id === args.role);
      if (!known) throw new Error(`Неизвестная chat-роль: ${args.role}`);
      const selection =
        args.selection && typeof args.selection === "object" && !Array.isArray(args.selection)
          ? (args.selection as AgentRoleSelection)
          : known.selection;
      const names = (input: unknown, fallback: string[] | undefined) =>
        Array.isArray(input)
          ? input.filter((item): item is string => typeof item === "string")
          : fallback;
      const avatar =
        args.avatar === null
          ? undefined
          : args.avatar !== undefined
            ? normalizeRoleAvatar(args.avatar)
            : known.avatar;
      const routerId =
        args.routerId === null
          ? undefined
          : typeof args.routerId === "string"
            ? args.routerId.trim() || undefined
            : known.routerId;
      return options.saveChat(args.role, {
        ...known,
        name: args.name,
        displayName: typeof args.displayName === "string" ? args.displayName : known.displayName,
        avatar,
        agent: args.agent,
        routerId,
        description: typeof args.description === "string" ? args.description : known.description,
        selection,
        prompt: typeof args.prompt === "string" ? args.prompt : known.prompt,
        template: typeof args.template === "boolean" ? args.template : known.template,
        skills: names(args.skills, known.skills),
        mcp: names(args.mcp, known.mcp),
      });
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.roles.delete",
    palette: false,
    title: "Удалить chat-роль",
    description:
      "Удаляет chat-роль. Уже начатые чаты продолжают работать со своим снимком; роль перестаёт появляться в меню новой сессии.",
    arguments: { role: "string: id chat-роли" },
    enabled: () => !busy.value,
    run: (value) => {
      const args = commandArgs(value);
      if (typeof args.role !== "string" || !args.role) throw new Error("role: id chat-роли");
      return options.removeChat(args.role);
    },
  });
  commands.scope.registerCommand({
    id: "ide.agent.roles.reorder",
    palette: false,
    title: "Изменить порядок chat-ролей",
    description:
      "Ставит chat-роли в указанный порядок. ids — массив id из ide.agent.roles.list; неизвестные и служебные роли игнорируются, отсутствующие в списке остаются на своих местах. Порядок виден в навигации настроек и в меню новой сессии.",
    arguments: { ids: "array: id chat-ролей в нужном порядке" },
    enabled: () => !busy.value,
    run: (value) => {
      const args = commandArgs(value);
      if (!Array.isArray(args.ids)) throw new Error("ids: массив id chat-ролей");
      const ids = args.ids.filter((id): id is string => typeof id === "string" && !!id);
      return options.reorderChat(ids);
    },
  });
}
