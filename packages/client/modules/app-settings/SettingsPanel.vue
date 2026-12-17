<script setup lang="ts">
import { computed, onMounted, watch } from "vue";
import {
  SettingsWorkbench,
  appSettingsSection,
  type SettingsReadoutState,
} from "../settings/index.ts";
import { readoutLines } from "../../common/utilities/tab-readout.ts";
import {
  formatBalance,
  providerIcon,
  providerOf,
  providerSection,
  useProviders,
} from "../provider/index.ts";
import { agentOf, agentSection, useAgentModes } from "../agent/index.ts";
import {
  RoleAvatar,
  agentRolesCatalog,
  loadAgentRoles,
  reorderAgentChatRoles,
  roleOf,
  roleSection,
} from "../agent-roles/index.ts";
import { agentBotsCatalog, botOf, botSection, loadBots } from "../agent-bots/index.ts";
import { loadPresetBundle, presetOf, presetSection, presetsOf } from "../agent-presets/index.ts";
import { roleDisplayName } from "@ai-projector/core/modules/agent-role/index.ts";
import { clientAgents } from "../agents-integration/catalog/index.ts";
import { settingsSections } from "./sections.ts";
const props = defineProps<{ selected?: string; embedded?: boolean }>();
const emit = defineEmits<{ select: [id: string] }>();
// Pages that became one adapter page; old links and restored tabs open the new section.
const legacySections: Record<string, string> = {
  "agent-integrations": "agents",
  "agent-sessions": "agents",
  "agent-features": "agents",
  "agent-bots": "agent-roles",
};
const rawCurrent = computed(() => {
  const id = props.selected ?? appSettingsSection.value;
  return legacySections[id] ?? id;
});
const current = computed(() => {
  const id = rawCurrent.value;
  const targetBotId = botOf(id);
  if (!targetBotId) return id;
  const bot = agentBotsCatalog.value.find((item) => item.id === targetBotId);
  if (!bot) return "agent-roles";
  const hasRole = agentRolesCatalog.value.some(
    (role) => role.kind === "chat" && role.id === bot.role.roleId,
  );
  return hasRole ? roleSection(bot.role.roleId) : botSection(bot.id);
});
function select(id: string) {
  if (props.selected === undefined) appSettingsSection.value = id;
  emit("select", id);
}

const serviceRoleIcons: Record<string, string> = {
  doctor: "stethoscope",
  lens: "eye",
  judge: "scale",
  listener: "mic",
  "commit-message": "git-commit",
};
// Each provider is a page of its own under "Модели и провайдеры", like scenarios in project settings.
const { providers, activeProviderId, balances, revision, load, loadBalances } = useProviders();
const { isEnabled, modeOf } = useAgentModes();
onMounted(() => {
  void load();
  void loadAgentRoles().catch(() => undefined);
  void loadBots().catch(() => undefined);
  void loadPresetBundle().catch(() => undefined);
});
// Balances follow every load or save, so a freshly saved key shows its balance right away.
watch(revision, () => void loadBalances());
const sections = computed(() =>
  settingsSections.map((section) => {
    if (section.id === "providers")
      return {
        ...section,
        props: {
          providerId: providerOf(rawCurrent.value),
          onOpen: (id?: string) => select(id ? providerSection(id) : "providers"),
        },
        items: providers.value.map((item) => {
          const balance = balances.value[item.id];
          return {
            id: providerSection(item.id),
            title: item.name.trim() || "без названия",
            icon: providerIcon(item),
            hint: !item.enabled
              ? "выкл"
              : balance?.status === "ready"
                ? formatBalance(balance.entries)
                : item.id === activeProviderId.value
                  ? "по умолчанию"
                  : undefined,
            problem: !item.url.trim() || (item.enabled && item.models.length === 0),
          };
        }),
      };
    if (section.id === "agent-roles") {
      const agents = clientAgents();
      const agentTitle = (backend: string) =>
        agents.find((agent) => agent.backend === backend)?.title ?? backend;
      const agentIcon = (backend: string) =>
        agents.find((agent) => agent.backend === backend)?.icon;
      const bots = agentBotsCatalog.value;
      const chat = agentRolesCatalog.value.filter((role) => role.kind === "chat");
      const service = agentRolesCatalog.value.filter((role) => role.kind === "service");
      const chatRoleIds = new Set(chat.map((role) => role.id));
      const botStateByRole = new Map<string, { paused: boolean }>();
      for (const bot of bots) {
        if (!chatRoleIds.has(bot.role.roleId)) continue;
        const prev = botStateByRole.get(bot.role.roleId);
        if (!prev) botStateByRole.set(bot.role.roleId, { paused: Boolean(bot.paused) });
        else prev.paused = prev.paused && Boolean(bot.paused);
      }
      const orphanBots = bots.filter((bot) => !chatRoleIds.has(bot.role.roleId));
      const ordered = [...chat, ...service];
      return {
        ...section,
        keywords: `${section.keywords} ${bots.map((bot) => bot.name).join(" ")} ${ordered
          .map((role) => `${role.name} ${role.displayName ?? ""}`)
          .join(" ")}`,
        props: {
          roleId: roleOf(rawCurrent.value),
          botId: botOf(rawCurrent.value),
          onOpenRole: (id?: string) => select(id ? roleSection(id) : "agent-roles"),
          onOpenBot: (id?: string) => select(id ? botSection(id) : "agent-roles"),
        },
        reorder: (ids: string[]) => {
          void reorderAgentChatRoles(ids.map(roleOf).filter((id): id is string => !!id)).catch(
            () => undefined,
          );
        },
        items: [
          ...ordered.map((role) => {
            if (role.kind === "service") {
              return {
                id: roleSection(role.id),
                title: roleDisplayName(role),
                icon: serviceRoleIcons[role.id] ?? "settings",
                hint: "служебная",
                locked: true,
              };
            }
            const linkedBot = botStateByRole.get(role.id);
            return {
              id: roleSection(role.id),
              title: roleDisplayName(role),
              badgeComponent: RoleAvatar,
              badgeProps: {
                avatar: role.avatar,
                name: roleDisplayName(role),
                fallbackIcon: agentIcon(role.agent),
                size: 18,
              },
              hint: linkedBot ? (linkedBot.paused ? "бот · пауза" : "бот") : agentTitle(role.agent),
            };
          }),
          ...orphanBots.map((bot) => ({
            id: botSection(bot.id),
            title: bot.name,
            badgeComponent: RoleAvatar,
            badgeProps: {
              avatar: bot.role.avatar,
              name: bot.name,
              fallbackIcon: agentIcon(bot.agent) ?? "bot",
              size: 18,
            },
            hint: bot.paused ? "бот · пауза" : "бот",
            locked: true,
          })),
        ],
      };
    }
    if (section.id === "agent-presets") {
      const list = presetsOf();
      return {
        ...section,
        keywords: `${section.keywords} ${list.map((item) => item.title).join(" ")}`,
        props: {
          presetId: presetOf(current.value),
          onOpen: (id?: string) => select(id ? presetSection(id) : "agent-presets"),
        },
        items: list.map((item) => ({
          id: presetSection(item.id),
          title: item.title || "Без названия",
          icon: item.form ? "list-checks" : "message-square",
          hint: item.form ? "форма" : "текст",
        })),
      };
    }
    if (section.id !== "agents") return section;
    const agents = clientAgents();
    return {
      ...section,
      // Adapter names are pages of this section, so search finds them here rather than nowhere.
      keywords: `${section.keywords} ${agents
        .map((agent) => `${agent.title} ${agent.backend} ${agent.program}`)
        .join(" ")}`,
      props: {
        agentId: agentOf(current.value),
        onOpen: (id?: string) => select(id ? agentSection(id) : "agents"),
      },
      items: agents.map((agent) => ({
        id: agentSection(agent.backend),
        title: agent.title,
        description: agent.caption,
        icon: agent.icon ?? "bot",
        hint: agent.builtin
          ? "встроенный"
          : !isEnabled(agent.program)
            ? "выкл"
            : modeOf(agent.program) === "gui"
              ? "чат"
              : undefined,
      })),
    };
  }),
);

// Что штатный агент видит во вкладке настроек Projector.
const readout = (state: SettingsReadoutState) => ({
  note: "Настройки Projector",
  text: readoutLines(
    `Раздел: ${state.sectionTitle || state.section || "—"}`,
    state.query ? `Поиск: «${state.query}»` : "",
    `Видимых разделов: ${state.visible}`,
  ),
});
</script>
<template>
  <SettingsWorkbench
    :sections="sections"
    :selected="current"
    :embedded="embedded"
    :read="readout"
    @select="select"
  />
</template>
