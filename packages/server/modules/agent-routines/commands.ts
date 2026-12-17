import { botAllowsProject } from "@ai-projector/core/modules/agent-bot/index.ts";
import { readBot } from "../agent-bots/index.ts";
import { COMMANDS } from "./command-catalog.ts";
import type { BotCommandSpec } from "./command-types.ts";

export interface BotCommandContext {
  botId: string;
  projectId: string;
  chat: string;
  scope: string;
}

const argsOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** A universal bot's catalog served by the server in its interactive Home Chat. */
export function botCommandOverlay(
  botId: string,
  chat: string,
): import("../agent/index.ts").CommandOverlay {
  const scope = `bot:${botId}`;
  return {
    scopes: new Set([scope]),
    commands: createBotServerCommands({ botId, projectId: "", chat, scope }),
  };
}

export function createBotServerCommands(
  context: BotCommandContext,
): (request: import("../agent/index.ts").CommandRequest) => Promise<unknown> {
  const allowedScopes = new Set([context.scope, `bot:${context.botId}`]);
  const commandContext = { botId: context.botId, projectId: context.projectId };
  const find = (id: string) => COMMANDS.find((command) => command.id === id);
  const publicSpec = (command: BotCommandSpec) => ({
    id: command.id,
    title: command.title,
    description: command.description,
    ...(command.arguments ? { arguments: command.arguments } : {}),
    scope: context.scope,
  });
  return async (request) => {
    const bot = await readBot(context.botId);
    if (!bot || !botAllowsProject(bot, context.projectId || undefined)) {
      throw new Error("Бот не найден");
    }
    const scopeContext = {
      surface: context.projectId ? "project" : "bot",
      projectId: context.projectId,
      botId: context.botId,
    };
    if (request.operation === "list") {
      const query = (request.query ?? "").toLocaleLowerCase();
      return {
        scopes: [{ id: context.scope, context: scopeContext }],
        commands: COMMANDS.filter((command) =>
          `${command.id} ${command.title} ${command.description}`
            .toLocaleLowerCase()
            .includes(query),
        ).map(publicSpec),
      };
    }
    if (!request.scope || !allowedScopes.has(request.scope))
      throw new Error("Область недоступна в текущем проекте");
    const id = request.command ?? "";
    const command = find(id);
    if (!command) throw new Error("Команда не зарегистрирована");
    if (request.operation === "describe") return { ...publicSpec(command), context: scopeContext };
    if (request.operation !== "execute") throw new Error("Неизвестная операция");
    return command.run(argsOf(request.args), commandContext);
  };
}
