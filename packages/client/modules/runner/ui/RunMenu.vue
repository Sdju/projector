<script setup lang="ts">
import { ProjectorIcon } from "../../ui/icons/index.ts";
import { UiStatusDot } from "../../ui/UiStatusDot/index.ts";
import { UiIslandHeader } from "../../ui/UiIslandHeader/index.ts";
import { UiStack } from "../../ui/UiStack/index.ts";
import { UiBadge } from "../../ui/UiBadge/index.ts";
import { UiActionRow } from "../../ui/UiActionRow/index.ts";
import { UiActionCopy } from "../../ui/UiActionCopy/index.ts";
import { UiIsland } from "../../ui/UiIsland/index.ts";
import { useIslandMenu } from "../../ui/runtime/index.ts";
import { computed, useId } from "vue";
import { UiButton } from "../../ui/UiButton/index.ts";
import { useCommandScope } from "../../ui/commands/index.ts";
import { useIdeCommands } from "../../ide/index.ts";
import { projectSettingsSection } from "../../catalog/index.ts";
import {
  isProcessActive,
  projectProcesses,
  type ProcessSnapshot,
  type Project,
  type ProjectCommand,
} from "../../project/index.ts";

/**
 * Запуск проекта в духе WebStorm: кнопка выполняет основной сценарий (или останавливает его),
 * а стрелка открывает остров со всеми сценариями. Сценарии могут работать одновременно.
 * Рамка острова охватывает кнопку, как у других островов.
 */
const props = defineProps<{
  project: Project;
  run: (id: string, args?: unknown) => void;
}>();
const { api } = useIdeCommands();
const menu = useIslandMenu({
  anchor: "right",
  initialFocus: ["button.main:not(:disabled)", "button:not(:disabled)"],
  returnFocus: ".arrow",
});
const { open, toggle, close } = menu;
const listId = useId();

const processes = computed(() => projectProcesses(props.project));
const activeProcesses = computed(() =>
  processes.value.filter((item) => isProcessActive(item.status)),
);
const defaultCommand = computed(
  () =>
    props.project.commands.find((item) => item.id === props.project.defaultCommandId) ??
    props.project.commands[0],
);
const defaultRuntime = computed(() => {
  const matched = defaultCommand.value
    ? processes.value.find((item) => item.commandId === defaultCommand.value?.id)
    : undefined;
  if (matched) return matched;
  return !props.project.processes && props.project.runtime ? props.project.runtime : undefined;
});
const defaultActive = computed(
  () => !!defaultRuntime.value && isProcessActive(defaultRuntime.value.status),
);
const defaultLabel = computed(
  () => defaultRuntime.value?.commandName ?? defaultCommand.value?.name ?? "запуск",
);
const label = computed(() => defaultCommand.value?.name ?? "—");
const headerLabel = computed(() => {
  const list = activeProcesses.value;
  if (!list.length) return "Запуск";
  if (list.length === 1) {
    const item = list[0];
    const state =
      item.status === "starting"
        ? "запускается"
        : item.status === "stopping"
          ? "останавливается"
          : "работает";
    return `${item.commandName ?? defaultCommand.value?.name ?? "сценарий"} · ${state}`;
  }
  return `Запущено сценариев: ${list.length}`;
});
const inactiveCommands = computed(() =>
  props.project.commands.filter((command) => {
    const process = processes.value.find((item) => item.commandId === command.id);
    return !process || !isProcessActive(process.status);
  }),
);
const statusTone = (process: ProcessSnapshot) =>
  process.status === "running" ? "success" : "warning";
const headerProcess = computed(
  () => activeProcesses.value.find((item) => item.status === "running") ?? activeProcesses.value[0],
);
const statusText = (process: ProcessSnapshot) =>
  process.status === "starting"
    ? "запускается"
    : process.status === "stopping"
      ? "останавливается"
      : "работает";
const commandStatus = (command: ProjectCommand) =>
  processes.value.find((item) => item.commandId === command.id)?.status;

const commands = useCommandScope(`project-run:${useId()}`, () => ({
  surface: "project-run",
  projectId: props.project.id,
  status: props.project.runtime?.status ?? "idle",
}));
commands.scope.registerCommand({
  id: "ide.project.run.scenarios.edit",
  title: "Редактировать сценарии запуска",
  description:
    "Открывает настройки проекта сразу на разделе «Сценарии»: названия и команды запуска, импорт из package.json.",
  run: () => editScenarios(),
});
commands.scope.registerCommand({
  id: "ide.project.run.menu.toggle",
  title: "Открыть или закрыть список сценариев запуска",
  description: "Показывает остров со всеми сценариями проекта, статусом и настройкой.",
  run: () => toggle(),
});

/** Действие острова закрывает его: пользователь видит результат в кнопке запуска. */
async function act(run: () => unknown) {
  close();
  await run();
}
function openProcess(process: ProcessSnapshot, mode: "server" | "window") {
  props.run("ide.project.run.open", { mode, command: process.commandId });
}
async function editScenarios() {
  close();
  projectSettingsSection.value = "scenarios";
  await api.executeCommand("ide.workbench.project.settings.open", undefined, {
    scope: `editor:${props.project.id}`,
  });
}
</script>

<template>
  <div :ref="menu.trigger" class="run" role="group" aria-label="Запуск проекта">
    <UiButton
      v-if="!defaultActive"
      size="sm"
      class="main"
      :disabled="!defaultCommand"
      :title="defaultCommand ? `Запустить: ${defaultCommand.cmd}` : 'Нет сценариев запуска'"
      data-command="ide.project.run.start"
      @click="run('ide.project.run.start')"
    >
      <ProjectorIcon name="play" class="play" aria-hidden="true" />{{ label }}
    </UiButton>
    <UiButton
      v-else
      size="sm"
      class="main running"
      :disabled="defaultRuntime?.status === 'stopping'"
      :title="`Остановить: ${defaultLabel}`"
      data-command="ide.project.run.stop"
      @click="
        run('ide.project.run.stop', { command: defaultRuntime?.commandId ?? defaultCommand?.id })
      "
    >
      <UiStatusDot
        class="dot"
        :tone="defaultRuntime?.status === 'running' ? 'success' : 'warning'"
        aria-hidden="true"
      /><span>{{ defaultLabel }}</span>
      <ProjectorIcon name="square" class="stop" aria-hidden="true" />
    </UiButton>
    <UiButton
      shape="icon"
      size="sm"
      class="arrow"
      title="Сценарии запуска"
      aria-label="Сценарии запуска"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? menu.id : undefined"
      data-command="ide.project.run.menu.toggle"
      @click="commands.run('ide.project.run.menu.toggle')"
    >
      <ProjectorIcon name="chevron-down" aria-hidden="true" />
    </UiButton>
  </div>
  <UiIsland :menu="menu" label="Сценарии запуска" :width="360">
    <UiIslandHeader chevron class="island-head" aria-label="Закрыть" @click="toggle(false)">
      <span class="head-label"
        ><UiStatusDot
          v-if="headerProcess"
          class="dot"
          :tone="statusTone(headerProcess)"
          aria-hidden="true"
        />{{ headerLabel }}</span
      >
    </UiIslandHeader>
    <div
      v-if="project.environment"
      class="env"
      :title="`${project.environment.image} · сеть: ${project.environment.network}`"
    >
      <ProjectorIcon name="container" aria-hidden="true" />Docker · {{ project.environment.image }}
    </div>
    <UiStack
      flow="flex"
      gap="none"
      v-if="activeProcesses.length"
      class="group"
      role="group"
      aria-label="Запущенные сценарии"
    >
      <div
        v-for="process in activeProcesses"
        :key="process.commandId ?? process.terminalId ?? 'scenario'"
        class="scenario active"
      >
        <UiActionRow
          class="item main"
          :disabled="!process.url"
          :title="process.url ? 'Открыть в браузере' : statusText(process)"
          @click="act(() => openProcess(process, 'server'))"
        >
          <UiStatusDot class="dot" :tone="statusTone(process)" aria-hidden="true" />
          <UiActionCopy
            :title="process.commandName ?? process.commandId ?? 'Сценарий'"
            :description="process.url || statusText(process)"
            :mono="!!process.url"
          />
        </UiActionRow>
        <UiButton
          v-if="process.url"
          shape="icon"
          size="sm"
          title="Открыть в браузере"
          :aria-label="`Открыть ${process.commandName ?? 'сценарий'} в браузере`"
          @click="act(() => openProcess(process, 'server'))"
        >
          <ProjectorIcon name="external-link" aria-hidden="true" />
        </UiButton>
        <UiButton
          shape="icon"
          size="sm"
          title="Открыть в окне"
          :aria-label="`Открыть ${process.commandName ?? 'сценарий'} в окне`"
          @click="act(() => openProcess(process, 'window'))"
        >
          <ProjectorIcon name="panels-top-left" aria-hidden="true" />
        </UiButton>
        <UiButton
          shape="icon"
          size="sm"
          :disabled="process.status === 'stopping'"
          title="Остановить"
          :aria-label="`Остановить ${process.commandName ?? 'сценарий'}`"
          @click="
            act(() => run('ide.project.run.stop', { command: process.commandId ?? undefined }))
          "
        >
          <ProjectorIcon name="square" aria-hidden="true" />
        </UiButton>
      </div>
    </UiStack>
    <UiStack flow="flex" gap="none" :id="listId" class="group" role="group" aria-label="Сценарии">
      <div v-for="command in inactiveCommands" :key="command.id" class="scenario">
        <UiActionRow
          class="item main"
          :data-command="'ide.project.run.start'"
          @click="act(() => run('ide.project.run.start', { command: command.id }))"
        >
          <ProjectorIcon
            name="play"
            class="play"
            :class="{ error: commandStatus(command) === 'error' }"
            aria-hidden="true"
          />
          <UiActionCopy :title="command.name" :description="command.cmd" mono />
          <UiBadge v-if="commandStatus(command) === 'error'">ошибка</UiBadge>
          <UiBadge v-if="command.id === project.defaultCommandId">основной</UiBadge>
        </UiActionRow>
        <UiButton
          shape="icon"
          size="sm"
          :title="`${command.name} в окне`"
          :aria-label="`Запустить ${command.name} в окне`"
          @click="act(() => run('ide.project.run.start', { command: command.id, mode: 'window' }))"
        >
          <ProjectorIcon name="panels-top-left" aria-hidden="true" />
        </UiButton>
      </div>
      <p v-if="!project.commands.length" class="empty">Сценариев пока нет</p>
    </UiStack>
    <UiActionRow
      separator="before"
      tone="muted"
      class="item settings"
      data-command="ide.project.run.scenarios.edit"
      @click="commands.run('ide.project.run.scenarios.edit')"
    >
      <ProjectorIcon name="settings-2" aria-hidden="true" />Настроить сценарии…
    </UiActionRow>
  </UiIsland>
</template>

<style scoped>
.run {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}
.run .main {
  gap: var(--sp-2);
}
.run svg,
.item svg,
.env svg,
.scenario svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.play {
  color: var(--run);
}
.play.error {
  color: var(--err);
}
.running .stop {
  color: var(--err);
}
.scenario .dot {
  width: 7px;
  height: 7px;
}
.head-label {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.env {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 2px var(--sp-2);
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.group + .group {
  border-top: 1px solid var(--line);
  margin-top: var(--sp-1);
  padding-top: var(--sp-1);
}
.scenario {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
}
.empty {
  margin: 0;
  padding: var(--sp-2);
  color: var(--muted);
}
</style>
