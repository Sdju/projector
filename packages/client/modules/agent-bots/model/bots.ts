import { computed, reactive } from "vue";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import { roleParam } from "../../agent-core/index.ts";
import { previewAgentRouterApi } from "../../agent-routers/index.ts";
import { clientAgentByBackend } from "../../agents-integration/catalog/index.ts";
import type { LocationQuery } from "vue-router";
import { projectRoute } from "../../project/index.ts";
import { readBots } from "../api/bots.ts";

const state = reactive({ bots: [] as AgentBot[], loaded: false, error: "" });
let loading: Promise<AgentBot[]> | undefined;

export const agentBotsCatalog = computed(() => state.bots);

export async function loadBots(force = false): Promise<AgentBot[]> {
  if (state.loaded && !force) return state.bots;
  if (loading) return loading;
  loading = readBots()
    .then((bots) => {
      state.bots = bots;
      state.loaded = true;
      state.error = "";
      return bots;
    })
    .catch((error) => {
      state.error = error instanceof Error ? error.message : "Не удалось загрузить ботов";
      throw error;
    })
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

export function applyBots(bots: AgentBot[]): void {
  state.bots = bots;
  state.loaded = true;
  state.error = "";
}

export async function botHomeTarget(bot: AgentBot, projectId = "") {
  let backend = bot.agent;
  const role = { ...bot.role, selection: { ...bot.role.selection } };
  if (role.routerId) {
    const { decision } = await previewAgentRouterApi({
      id: role.routerId,
      projectId: projectId || undefined,
      roleId: role.roleId,
      message: "",
    });
    backend = decision.chosen.backend;
    role.selection = decision.chosen.selection;
    delete role.routerId;
  }
  const agent = clientAgentByBackend(backend);
  if (!agent) throw new Error(`Агент недоступен: ${backend}`);
  return {
    tab: agent.builtin ? "agent" : agent.program,
    params: {
      chatId: bot.homeChatId,
      role: roleParam(role),
      title: bot.name,
      ...(!bot.projectId ? { global: "1" } : {}),
    },
    agent: backend,
    roleSnapshot: role,
  };
}

/**
 * The page that opens a bot's Home Chat: its project, or for a universal bot the project already
 * open (`current`), else the first one. `undefined` when there is no such project.
 */
export function botHomeLocation(
  bot: AgentBot,
  projects: readonly { id: string; path: string }[],
  current?: { path: string; query: LocationQuery },
): { path: string; query: LocationQuery } | undefined {
  if (!bot.projectId && current)
    return { path: current.path, query: { ...current.query, bot: bot.id } };
  const project = bot.projectId ? projects.find((item) => item.id === bot.projectId) : projects[0];
  return project ? { path: projectRoute(project.path), query: { bot: bot.id } } : undefined;
}

export const botSection = (id: string) => `agent-bot:${id}`;
export const botOf = (section: string): string | undefined =>
  section.startsWith("agent-bot:") ? section.slice("agent-bot:".length) : undefined;
