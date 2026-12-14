<script setup lang="ts">
import { computed, watch } from "vue";
import UiPanel from "../../../common/ui/UiPanel.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import {
  SettingsWorkbench,
  type SettingsReadoutState,
  type SettingsSection,
} from "../../settings/index.ts";
import { readoutLines } from "../../../common/utilities/tab-readout.ts";
import type { Project } from "../../project/index.ts";
import { shortcutKey } from "@ai-projector/core/modules/ide/index.ts";
import {
  AgentProjectRoles,
  RoleAvatar,
  loadProjectRoleState,
  projectRoleOf,
  projectRoleSection,
  projectRolesOf,
  reorderProjectRoleState,
} from "../../agent-roles/index.ts";
import { clientAgents } from "../../agents-integration/catalog/index.ts";
import { roleDisplayName } from "@ai-projector/core/modules/agent-role/index.ts";
import {
  AgentPresetsSettings,
  loadPresetBundle,
  presetsOf,
  projectPresetOf,
  projectPresetSection,
} from "../../agent-presets/index.ts";
import { ProjectWidgets } from "../../project-widgets/index.ts";
import { ProjectPlugins } from "../../project-plugins/index.ts";
import { ProjectAppearanceSettings } from "../../appearance/index.ts";
import {
  projectSettingsSection as selected,
  scenarioSection,
  scenarioOf,
} from "../model/project-settings-nav.ts";
import { createProjectSettingsForm } from "../model/project-settings-form.ts";
import ProjectGeneralSection from "./settings/ProjectGeneralSection.vue";
import ProjectScenariosSection from "./settings/ProjectScenariosSection.vue";
import ProjectRemoveSection from "./settings/ProjectRemoveSection.vue";

const props = defineProps<{ project: Project; afterRemove: () => unknown }>();
const emit = defineEmits<{ dirty: [value: boolean] }>();
const form = createProjectSettingsForm(() => props.project, {
  afterRemove: props.afterRemove,
  onDirty: (value) => emit("dirty", value),
});
const { dirty, busy, error, notice, validation } = form;
defineExpose({ canLeave: form.canLeave, save: form.save });
watch(
  () => props.project.id,
  (id) => {
    void loadProjectRoleState(id).catch(() => undefined);
    void loadPresetBundle(id).catch(() => undefined);
  },
  { immediate: true },
);

/** Новый раздел настроек проекта — одна запись здесь: список, поиск и навигация общие с настройками Projector. */
const sections = computed<SettingsSection[]>(() => [
  {
    id: "general",
    title: "Основное",
    group: "Проект",
    icon: "sliders-horizontal",
    description: "Название, папка и иконка проекта.",
    keywords: "имя название иконка icon папка путь",
    component: ProjectGeneralSection,
  },
  {
    id: "scenarios",
    title: "Сценарии",
    group: "Запуск",
    icon: "play",
    description:
      "Команды запуска проекта: dev, build, test и свои. Можно импортировать из package.json.",
    keywords: "команды запуск scripts package.json npm pnpm dev build test сценарии",
    component: ProjectScenariosSection,
    props: { scenarioId: scenarioOf(selected.value) },
    // Each scenario is a page of its own in the navigation, under the "Запуск" group; dragging reorders them.
    reorder: (ids: string[]) =>
      form.setCommandOrder(ids.map(scenarioOf).filter((id): id is string => !!id)),
    items: form.draft.value.commands.map((command) => ({
      id: scenarioSection(command.id),
      title: command.name.trim() || "без названия",
      icon: "terminal",
      hint: command.id === form.draft.value.defaultCommandId ? "основной" : undefined,
      problem: !!form.problemOf(command.id),
    })),
  },
  {
    id: "appearance",
    title: "Оформление",
    group: "Проект",
    icon: "palette",
    description:
      "Цветовая схема и размеры шрифта из .projector/appearance.json. Файл действует только после доверия.",
    keywords: "оформление appearance схема тема шрифт размер чат редактор терминал доверие trust",
    component: ProjectAppearanceSettings,
    props: { project: props.project },
  },
  {
    id: "roles",
    title: "Роли проекта",
    group: "Агент",
    icon: "sparkles",
    description:
      "Chat-роли из .projector/roles.json: агент, модель и настройки. Файл действует только после доверия.",
    keywords: "роли agent roles проект чат пресет preset модель доверие trust",
    component: AgentProjectRoles,
    props: {
      project: props.project,
      roleId: projectRoleOf(selected.value),
      onOpen: (id?: string) => {
        selected.value = id ? projectRoleSection(id) : "roles";
      },
    },
    reorder: (ids: string[]) => {
      void reorderProjectRoleState(
        props.project.id,
        ids.map(projectRoleOf).filter((id): id is string => !!id),
      ).catch(() => undefined);
    },
    items: (projectRolesOf(props.project.id)?.roles ?? []).map((role) => {
      const agent = clientAgents().find((item) => item.backend === role.agent);
      return {
        id: projectRoleSection(role.id),
        title: roleDisplayName(role),
        badgeComponent: RoleAvatar,
        badgeProps: {
          avatar: role.avatar,
          name: roleDisplayName(role),
          fallbackIcon: agent?.icon,
          size: 18,
        },
        hint: agent?.title ?? role.agent,
      };
    }),
  },
  {
    id: "presets",
    title: "Пресеты проекта",
    group: "Агент",
    icon: "zap",
    description:
      "Стартовые запросы из .projector/presets.json: текст или форма для любого агента. Файл действует после доверия.",
    keywords: "пресеты preset старт чипы chips запросы форма prompt доверие trust",
    component: AgentPresetsSettings,
    props: {
      project: props.project,
      presetId: projectPresetOf(selected.value),
      onOpen: (id?: string) => {
        selected.value = id ? projectPresetSection(id) : "presets";
      },
    },
    items: presetsOf(props.project.id).map((preset) => ({
      id: projectPresetSection(preset.id),
      title: preset.title || "Без названия",
      icon: preset.form ? "list-checks" : "message-square",
      hint: preset.form ? "форма" : "текст",
    })),
  },
  {
    id: "widgets",
    title: "Виджеты проекта",
    group: "Агент",
    icon: "layout-template",
    description:
      "Свои компоненты из .projector/widgets.json: шаблон, данные и формы. Файл действует только после доверия.",
    keywords: "виджеты widgets компоненты agent проект шаблон данные доверие trust",
    component: ProjectWidgets,
    props: { project: props.project },
  },
  {
    id: "plugins",
    title: "Плагины проекта",
    group: "Проект",
    icon: "puzzle",
    description:
      "Пакеты из .projector/plugins: панели, вкладки, языки, агенты и HTTP. Код запускается только после доверия в проекте.",
    keywords:
      "плагины plugins расширения панели вкладки языки агенты http доверие trust .projector",
    component: ProjectPlugins,
    props: { project: props.project },
  },
  {
    id: "remove",
    title: "Убрать проект",
    group: "Управление",
    icon: "trash-2",
    description: "Убрать проект из Projector; файлы на диске не удаляются.",
    keywords: "удалить убрать delete remove",
    component: ProjectRemoveSection,
  },
]);

function saveKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && shortcutKey(event) === "s") {
    event.preventDefault();
    event.stopPropagation();
    void form.save();
  }
}

// Что штатный агент видит во вкладке настроек проекта: черновик формы и текущий раздел.
const readout = (state: SettingsReadoutState) => {
  const draft = form.draft.value;
  const commands = draft.commands.map(
    (command) =>
      `${command.id === draft.defaultCommandId ? "• " : "  "}${command.name || "(без имени)"} — ${
        command.cmd || "(без команды)"
      }`,
  );
  return {
    note: `Настройки проекта · ${props.project.name}`,
    text: readoutLines(
      `Проект: ${draft.name || "(без имени)"}`,
      `Путь: ${draft.path}`,
      `Раздел: ${state.sectionTitle || state.section || "—"}`,
      draft.url ? `Адрес: ${draft.url} · режим ${draft.mode}` : `Режим: ${draft.mode}`,
      draft.icon ? `Иконка: ${draft.icon}` : "Иконка: не задана",
      `Команды:\n${commands.join("\n")}`,
      `Изменения: ${form.dirty.value ? "есть несохранённые" : "нет"}`,
      form.error.value ? `Ошибка: ${form.error.value}` : "",
      form.dirty.value && form.validation.value ? `Проверка: ${form.validation.value}` : "",
      state.query ? `Поиск: «${state.query}»` : "",
    ),
  };
};
</script>

<template>
  <UiPanel
    as="form"
    sizing="flex"
    class="project-settings"
    aria-label="Настройки проекта"
    @submit.prevent="form.save"
    @keydown.capture="saveKey"
  >
    <SettingsWorkbench
      embedded
      title="Настройки проекта"
      scope="settings:project"
      sidebar-icon="sliders-horizontal"
      sidebar-group="settings"
      :sections="sections"
      :selected="selected"
      :read="readout"
      @select="selected = $event"
    >
      <template #footer>
        <div class="save-bar">
          <span class="save-status" role="status">{{
            notice || (dirty ? "Есть несохранённые изменения" : "Нет изменений")
          }}</span>
          <UiButton :disabled="busy || !dirty" @click="form.reset()">Сбросить</UiButton>
          <UiButton appearance="solid" type="submit" :disabled="busy || !dirty">{{
            busy ? "сохраняю…" : "Сохранить"
          }}</UiButton>
        </div>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-else-if="dirty && validation" class="error" role="status">{{ validation }}</p>
      </template>
    </SettingsWorkbench>
  </UiPanel>
</template>

<style scoped>
.project-settings {
  font-size: var(--fs-xs);
}
.save-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-3);
}
.save-status {
  margin-right: auto;
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.error {
  margin: var(--sp-2) 0 0;
  color: var(--err);
}
</style>
