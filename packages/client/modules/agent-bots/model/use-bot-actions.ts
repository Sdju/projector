import { ref, watch, type Ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { AgentBot } from "@ai-projector/core/modules/agent-bot/index.ts";
import type { Project } from "@ai-projector/core/modules/project/index.ts";
import {
  forgetBotMemory,
  readBotMemory,
  updateBot as updateBotApi,
  writeBotMemory,
} from "../api/bots.ts";
import { applyBots, botHomeLocation } from "./bots.ts";

/**
 * Shared operational state and actions for a selected bot: busy/error tracking,
 * project scope label, pause/resume, Home Chat navigation, and memory CRUD.
 */
export function useBotActions(selected: Ref<AgentBot | undefined>, projects: Ref<Project[]>) {
  const route = useRoute();
  const router = useRouter();
  const busy = ref("");
  const error = ref("");
  const memory = ref("");
  const memoryDraft = ref("");

  const projectOf = (id?: string) =>
    id ? projects.value.find((project) => project.id === id) : undefined;
  const scopeLabelOf = (bot: AgentBot) =>
    bot.projectId ? (projectOf(bot.projectId)?.name ?? bot.projectId) : "Все проекты";

  async function perform<T>(key: string, action: () => Promise<T>): Promise<T> {
    busy.value = key;
    error.value = "";
    try {
      return await action();
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : "Не удалось выполнить действие";
      throw cause;
    } finally {
      busy.value = "";
    }
  }

  async function setPaused(bot: AgentBot, paused: boolean) {
    return perform(bot.id, async () => {
      const data = await updateBotApi(bot.id, { paused });
      applyBots(data.bots);
      return data.bot;
    });
  }

  async function openHome(bot: AgentBot) {
    const location = botHomeLocation(
      bot,
      projects.value,
      route.name === "project" ? route : undefined,
    );
    if (!location)
      throw new Error(
        bot.projectId ? "Проект бота не найден" : "Сначала добавьте проект в Projector",
      );
    await router.push(location);
  }

  async function loadMemory(bot: AgentBot) {
    const data = await perform(`memory:${bot.id}`, () => readBotMemory(bot.id));
    memory.value = data.text;
    memoryDraft.value = data.text;
  }

  async function saveMemory(bot: AgentBot, text?: string) {
    return perform(`memory:${bot.id}`, async () => {
      const data = await writeBotMemory(bot.id, text ?? memoryDraft.value);
      memory.value = data.text;
      memoryDraft.value = data.text;
      return data;
    });
  }

  async function forget(bot: AgentBot, fact: string) {
    return perform(`memory:${bot.id}`, async () => {
      const data = await forgetBotMemory(bot.id, fact);
      memory.value = data.text;
      memoryDraft.value = data.text;
      return data;
    });
  }

  watch(
    selected,
    (bot) => {
      memory.value = "";
      memoryDraft.value = "";
      if (bot) void loadMemory(bot).catch(() => undefined);
    },
    { immediate: true },
  );

  return {
    busy,
    error,
    memory,
    memoryDraft,
    perform,
    projectOf,
    scopeLabelOf,
    setPaused,
    openHome,
    loadMemory,
    saveMemory,
    forget,
  };
}
