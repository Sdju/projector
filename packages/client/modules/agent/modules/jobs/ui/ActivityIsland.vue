<script setup lang="ts">
import { ProjectorIcon } from "../../../../ui/icons/index.ts";
import { computed } from "vue";
import { useRouter } from "vue-router";
import { UiActionRow } from "../../../../ui/UiActionRow/index.ts";
import { UiButton } from "../../../../ui/UiButton/index.ts";
import { UiInline } from "../../../../ui/UiInline/index.ts";
import { UiIsland } from "../../../../ui/UiIsland/index.ts";
import { UiIslandLabel } from "../../../../ui/UiIslandLabel/index.ts";
import { UiSpinner } from "../../../../ui/UiSpinner/index.ts";
import { commandArgs, optionalStringArg, useCommandScope } from "../../../../ui/commands/index.ts";
import { useIslandMenu } from "../../../../ui/runtime/index.ts";
import { useAgentActivity, type AgentActivityItem } from "../model/activity.ts";
import { requestChatTab, requestJobTab } from "../../../../agent-core/index.ts";
import { formatElapsed, useElapsedClock } from "../../../../agent-core/index.ts";
import { projectProcesses, projectRoute, useProjects } from "../../../../project/index.ts";
import { useRunner } from "../../../../runner/index.ts";

/**
 * The counter in the header as an island: running projects and agents at work, one click away.
 * `scope` distinguishes copies of the trigger on one page (header and the mobile terminal header).
 */
const props = withDefaults(defineProps<{ scopeId?: string }>(), { scopeId: "activity" });
const { projects } = useProjects();
const runner = useRunner();
const router = useRouter();
const { items: agents } = useAgentActivity();

const running = computed(() =>
  projects.value.flatMap((project) =>
    projectProcesses(project)
      .filter((process) => process.status === "running")
      .map((process) => ({
        key: `${project.id}:${process.commandId ?? process.terminalId ?? ""}`,
        project,
        process,
      })),
  ),
);
const total = computed(() => running.value.length + agents.value.length);
const summary = computed(
  () => `Запущено сценариев: ${running.value.length}, агентов за работой: ${agents.value.length}`,
);
const nameOf = (id: string) => projects.value.find((item) => item.id === id)?.name ?? id;

// The time each working agent has already spent: one shared clock for the whole island.
const now = useElapsedClock();
function agentSub(agent: AgentActivityItem) {
  const time =
    agent.busy && agent.startedAt !== undefined
      ? `работает ${formatElapsed(now.value - agent.startedAt)}`
      : "";
  const what = agent.tasks ? `в фоне: ${agent.tasks}` : agent.topic;
  return [time, what].filter(Boolean).join(" · ");
}

const menu = useIslandMenu({
  anchor: "right",
  initialFocus: [".row"],
  items: "a.row, button",
  returnFocus: ".trigger",
});

const commands = useCommandScope(props.scopeId, () => ({ surface: "activity" }));
commands.scope.registerCommand({
  id: "ide.activity.toggle",
  title: "Показать запущенные проекты и агентов",
  description:
    "Открывает или закрывает остров активности: запущенные проекты (с остановкой) и агенты, которые сейчас работают.",
  run: () => menu.toggle(),
});
commands.scope.registerCommand({
  id: "ide.activity.project.stop",
  title: "Остановить сценарий из списка активности",
  description: "Останавливает выбранный запуск проекта в острове активности.",
  arguments: { projectId: "string", command: "string?: id сценария" },
  palette: false,
  run: (value) => {
    const args = commandArgs(value);
    const projectId = optionalStringArg(args, "projectId");
    const commandId = optionalStringArg(args, "command");
    const entry = running.value.find(
      ({ project, process }) =>
        project.id === projectId && (!commandId || process.commandId === commandId),
    );
    if (!entry) throw new Error("Запущенный проект не найден");
    return runner.stop(entry.project.id, entry.process.commandId ?? undefined);
  },
});

function hrefOf(path: string) {
  return router.resolve(projectRoute(path)).href;
}
function openProject(path: string) {
  menu.close(false);
  void router.push(projectRoute(path));
}
function activate(event: MouseEvent, path: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  openProject(path);
}
function openAgent(agent: AgentActivityItem) {
  const project = projects.value.find((item) => item.id === agent.projectId);
  // A background job opens as its own tab of the project.
  if (agent.job) requestJobTab(agent.projectId, agent.job.id);
  // A chat opens as its tab (or gets the focus), which rejoins the answer the agent still writes.
  else requestChatTab(agent.projectId, agent.chat);
  if (project) openProject(project.path);
  else menu.close(false);
}
</script>

<template>
  <div :ref="(element) => (menu.trigger.value = element as HTMLElement)" class="activity">
    <button
      type="button"
      class="trigger count"
      :class="{ active: total }"
      :title="summary"
      :aria-label="summary"
      :aria-expanded="menu.open.value"
      :aria-controls="menu.id"
      @click="menu.toggle()"
    >
      <span class="count-dot" aria-hidden="true" />{{ total }}
    </button>
  </div>
  <UiIsland :menu="menu" label="Запущенные проекты и агенты" :width="320">
    <p v-if="!total" class="empty">Ничего не запущено</p>
    <template v-if="running.length">
      <UiIslandLabel>Проекты</UiIslandLabel>
      <UiInline v-for="entry in running" :key="entry.key" :gap="1" justify="normal" align="center">
        <UiActionRow
          class="row"
          :href="hrefOf(entry.project.path)"
          @click="activate($event, entry.project.path)"
        >
          <span class="dot" aria-hidden="true" />
          <span class="name u-truncate">{{ entry.project.name }}</span>
          <span class="sub u-truncate">{{ entry.process.commandName }}</span>
        </UiActionRow>
        <UiButton
          shape="icon"
          size="sm"
          title="Остановить сценарий"
          aria-label="Остановить сценарий"
          @click="
            commands.run('ide.activity.project.stop', {
              projectId: entry.project.id,
              command: entry.process.commandId ?? undefined,
            })
          "
        >
          <ProjectorIcon name="square" aria-hidden="true" />
        </UiButton>
      </UiInline>
    </template>
    <template v-if="agents.length">
      <UiIslandLabel :divided="running.length > 0">Агенты</UiIslandLabel>
      <UiActionRow
        v-for="agent in agents"
        :key="agent.chat"
        class="row"
        :title="agent.topic"
        @click="openAgent(agent)"
      >
        <UiSpinner v-if="agent.busy" />
        <ProjectorIcon
          name="circle-alert"
          v-else-if="agent.needsUser"
          class="alert"
          aria-hidden="true"
        />
        <ProjectorIcon name="bot" v-else class="bot" aria-hidden="true" />
        <span class="name u-truncate">{{ agent.agent }} · {{ nameOf(agent.projectId) }}</span>
        <span v-if="agent.needsUser" class="badge">ждёт вас</span>
        <span class="sub u-truncate">{{ agentSub(agent) }}</span>
      </UiActionRow>
    </template>
  </UiIsland>
</template>

<style scoped>
.trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 2px var(--sp-2);
  border: 0;
  border-radius: var(--r-full);
  background: none;
  color: var(--muted);
  font: inherit;
  font-family: var(--mono);
  font-size: var(--fs-xs);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.trigger:hover,
.trigger[aria-expanded="true"] {
  background: var(--hover);
  color: var(--text);
}
.count-dot,
.dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: var(--r-full);
  background: var(--faint);
}
.count.active .count-dot,
.dot {
  background: var(--run);
}
svg {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}
.row {
  min-width: 0;
  flex: 1;
}
.name {
  min-width: 0;
  flex: 0 1 auto;
}
.sub {
  min-width: 0;
  flex: 1;
  color: var(--faint);
  font-size: var(--fs-2xs);
}
.bot {
  color: var(--faint);
}
.alert,
.badge {
  color: var(--warn, var(--err));
}
.badge {
  flex-shrink: 0;
  font-size: var(--fs-2xs);
}
.empty {
  margin: 0;
  padding: var(--sp-2);
  color: var(--faint);
}
/* The terminal header on a phone is 36px high: keep the tap target usable there. */
@media (max-width: 700px), (max-width: 1050px) and (max-height: 500px) and (pointer: coarse) {
  .trigger {
    min-height: 32px;
    padding-inline: var(--sp-2);
  }
}
</style>
