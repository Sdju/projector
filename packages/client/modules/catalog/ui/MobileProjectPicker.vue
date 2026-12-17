<script setup lang="ts">
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { useIdeCommands } from "../../ide/index.ts";
import { useCommandScope, commandArgs } from "../../../common/utilities/commands.ts";
import { useCompactViewport } from "../../../common/utilities/compact-viewport.ts";
import { useSheetDismiss } from "../../../common/utilities/sheet-dismiss.ts";
import UiPopupSurface from "../../../common/ui/UiPopupSurface.vue";
import {
  useProjects,
  projectRoute,
  isAbsoluteLocalPath,
  projectIconUrl,
  type ProjectLocation,
} from "../../project/index.ts";
import { clientGitHostForPath } from "../../git-hosts/index.ts";
import PathBar from "./PathBar.vue";

const props = defineProps<{ project: ProjectLocation }>();
const router = useRouter();
const { api } = useIdeCommands();
const { projects } = useProjects();
const open = ref(false);
const compact = useCompactViewport();
const sheet = ref<InstanceType<typeof UiPopupSurface>>();
const sheetElement = computed(() => sheet.value?.element);
useSheetDismiss({
  element: sheetElement,
  enabled: compact,
  close: () => (open.value = false),
});
const choices = computed(() => [
  props.project,
  ...projects.value.filter((item) => item.id !== props.project.id),
]);
const commands = useCommandScope("mobile-project-picker", () => ({ surface: "workbench" }));
commands.scope.registerCommand({
  id: "ide.project.picker.toggle",
  title: "Открыть или закрыть выбор проекта",
  description: "Показывает мобильный выбор проекта, путь к папке и навигацию.",
  run: () => {
    open.value = !open.value;
  },
});
commands.scope.registerCommand({
  id: "ide.project.picker.navigate",
  title: "Открыть проект или страницу",
  description:
    "Открывает папку проекта либо поиск, список проектов или настройки из мобильной шапки.",
  arguments: {
    path: "Абсолютный путь к папке проекта, gh:/owner/repository или gl:/<instance>/<group>/<project>",
    page: "search или settings",
  },
  run: async (value) => {
    const { path, page } = commandArgs(value);
    if (page === "settings" && path === undefined) {
      await api.executeCommand("ide.workbench.settings.open", undefined, {
        scope: `editor:${props.project.id}`,
      });
      open.value = false;
      return;
    }
    const pages: Record<string, string> = {
      search: "/",
      settings: "/settings",
    };
    const target =
      typeof path === "string" && (isAbsoluteLocalPath(path) || Boolean(clientGitHostForPath(path)))
        ? projectRoute(path)
        : typeof page === "string"
          ? pages[page]
          : undefined;
    if (!target) throw new Error("Укажите путь проекта или страницу");
    await router.push(target);
    open.value = false;
  },
});
const navigate = (path: string) =>
  commands.scope.executeCommand<void>("ide.project.picker.navigate", { path });
function hrefOf(path: string) {
  return router.resolve(projectRoute(path)).href;
}
/** A modified click keeps the native link; a primary click stays in this surface. */
function activate(event: MouseEvent, path: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  void commands.run("ide.project.picker.navigate", { path });
}
</script>

<template>
  <div class="picker" @keydown.esc.stop="open && commands.run('ide.project.picker.toggle')">
    <button
      class="trigger"
      aria-label="Выбрать проект"
      :aria-expanded="open"
      @click="commands.run('ide.project.picker.toggle')"
    >
      <img :src="projectIconUrl(project)" alt="" width="22" height="22" />
      <span class="u-truncate">{{ project.name }}</span
      ><ProjectorIcon name="chevron-down" aria-hidden="true" />
    </button>
    <button
      v-if="open"
      class="backdrop"
      aria-label="Закрыть выбор проекта"
      @click="commands.run('ide.project.picker.toggle')"
    />
    <UiPopupSurface
      v-if="open"
      ref="sheet"
      class="sheet mobile-sheet"
      border="strong"
      @keydown.esc.stop="commands.run('ide.project.picker.toggle')"
    >
      <span v-if="compact" class="sheet-grabber" aria-hidden="true" />
      <div class="sheet-heading">
        <span>Выбор проекта</span>
        <button
          aria-label="Закрыть выбор проекта"
          @click="commands.run('ide.project.picker.toggle')"
        >
          <ProjectorIcon name="x" />
        </button>
      </div>
      <PathBar :path="project.path" :navigate="navigate" />
      <div class="projects" aria-label="Проекты">
        <a
          v-for="item in choices"
          :key="item.id"
          :href="hrefOf(item.path)"
          class="choice"
          :class="{ selected: item.id === project.id }"
          @click="activate($event, item.path)"
        >
          <img :src="projectIconUrl(item)" alt="" width="22" height="22" />
          <span
            ><strong class="u-truncate">{{ item.name }}</strong
            ><small class="u-truncate">{{ item.path }}</small></span
          >
        </a>
      </div>
      <nav>
        <button @click="commands.run('ide.project.picker.navigate', { page: 'search' })">
          Поиск
        </button>
        <button @click="commands.run('ide.project.picker.navigate', { page: 'settings' })">
          Настройки
        </button>
      </nav>
    </UiPopupSurface>
  </div>
</template>

<style scoped>
/* Лист привязан к шапке (.top), а не к самой кнопке: он занимает всю её ширину */
.picker {
  min-width: 0;
  flex: 1;
}
.trigger {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  max-width: 100%;
  height: 36px;
  font-size: var(--fs-sm);
  padding-inline: var(--sp-2);
  text-align: left;
}
.trigger span {
  flex: 0 1 auto;
  min-width: 0;
}
img {
  flex: none;
  object-fit: contain;
}
svg {
  width: 18px;
  height: 18px;
  flex: none;
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-popover);
  background: transparent;
}
.sheet {
  z-index: calc(var(--z-popover) + 1);
  padding: var(--sp-2);
}
.sheet-grabber {
  display: block;
  width: 36px;
  height: 4px;
  margin: 0 auto var(--sp-2);
  border-radius: var(--r-full);
  background: var(--line-strong);
  opacity: 0.9;
}
.sheet-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: var(--muted);
  font-size: var(--fs-sm);
}
.sheet-heading button {
  width: 44px;
  height: 44px;
}
.projects {
  display: flex;
  flex-direction: column;
  max-height: 50dvh;
  overflow: auto;
  margin-block: var(--sp-2);
}
.choice {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  box-sizing: border-box;
  padding: var(--sp-3) var(--sp-2);
  text-align: left;
}
.choice.selected,
.choice:hover {
  background: var(--hover);
}
.projects span {
  min-width: 0;
}
strong,
small {
  display: block;
}
strong {
  font-size: var(--fs-sm);
  font-weight: 500;
}
small {
  font-size: var(--fs-2xs);
  color: var(--muted);
}
nav {
  display: flex;
  justify-content: space-between;
  border-top: 1px solid var(--line);
}
nav button {
  min-height: 44px;
  padding: var(--sp-2);
  font-size: var(--fs-xs);
}
</style>
