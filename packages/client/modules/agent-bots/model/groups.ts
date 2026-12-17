import { computed, reactive } from "vue";
import type { BotGroup } from "@ai-projector/core/modules/agent-bot/index.ts";
import { readBotGroups } from "../api/groups.ts";

const state = reactive({
  groups: [] as BotGroup[],
  loaded: false,
  error: "",
  signals: {} as Record<string, number>,
});
let loading: Promise<BotGroup[]> | undefined;

export const agentBotGroupsCatalog = computed(() => state.groups);
export const agentBotGroupsLoaded = computed(() => state.loaded);

export function botGroupSignal(groupId: string): number {
  return state.signals[groupId] ?? 0;
}

export function notifyBotGroupChanged(groupId: string): void {
  state.signals[groupId] = (state.signals[groupId] ?? 0) + 1;
}

export async function loadBotGroups(force = false): Promise<BotGroup[]> {
  if (state.loaded && !force) return state.groups;
  if (loading) return loading;
  loading = readBotGroups()
    .then((groups) => {
      state.groups = groups;
      state.loaded = true;
      state.error = "";
      return groups;
    })
    .catch((error) => {
      state.error = error instanceof Error ? error.message : "Не удалось загрузить общие чаты";
      throw error;
    })
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

export function applyBotGroups(groups: BotGroup[]): void {
  state.groups = groups;
  state.loaded = true;
  state.error = "";
}
