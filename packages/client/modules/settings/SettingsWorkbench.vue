<script setup lang="ts">
import ProjectorIcon from "../../common/icons/ProjectorIcon.vue";
import UiToolbar from "../../common/ui/UiToolbar.vue";
import UiControl, { type UiControlHandle } from "../../common/ui/UiControl.vue";
import UiInline from "../../common/ui/UiInline.vue";
import UiControlScope from "../../common/ui/UiControlScope.vue";
import UiScrollArea from "../../common/ui/UiScrollArea.vue";
import { UiSidebarHeader } from "../sidebar/index.ts";
import UiSidebarSearch from "../../common/ui/UiSidebarSearch.vue";
import { computed, nextTick, ref, watch } from "vue";
import { useIslandMenu } from "../../common/utilities/island-menu.ts";
import UiButton from "../../common/ui/UiButton.vue";
import { useCommandScope } from "../../common/utilities/commands.ts";
import { useTabReadout, type TabReadout } from "../../common/utilities/tab-readout.ts";
import { useTabSidebar } from "../../common/utilities/tab-sidebar.ts";
import type { SettingsReadoutState, SettingsSection } from "./sections.ts";
import { filterSettingsSections, settingsPageItems, settingsPageOf } from "./query.ts";
import { registerSettingsCommands } from "./model/commands.ts";
import { buildSettingsHeading } from "./model/heading.ts";
import SettingsNavigationMenu from "./SettingsNavigationMenu.vue";
import SettingsSidebar from "./SettingsSidebar.vue";
import SettingsPagesIndex from "./SettingsPagesIndex.vue";
import SettingsSectionHeading from "./SettingsSectionHeading.vue";

const props = withDefaults(
  defineProps<{
    sections: SettingsSection[];
    selected: string;
    embedded?: boolean;
    /** Заголовок и подпись области; у настроек проекта свои. */
    title?: string;
    /** Идентификатор области команд: у одновременно открытых настроек он разный. */
    scope?: string;
    /** Иконка динамической секции в боковой панели IDE. */
    sidebarIcon?: string;
    /** Группа динамической секции в полосе разделов IDE. */
    sidebarGroup?: string;
    /** Что штатный агент видит во вкладке настроек: собирает владелец вкладки. */
    read?: (state: SettingsReadoutState) => TabReadout;
  }>(),
  { title: "Настройки", scope: "settings", sidebarIcon: "settings" },
);
const emit = defineEmits<{ select: [id: string] }>();
const query = ref("");
const search = ref<UiControlHandle>();
const sidebarSearch = ref<InstanceType<typeof UiSidebarSearch>>();
const sidebar = ref<InstanceType<typeof SettingsSidebar>>();
const menu = useIslandMenu({
  anchor: "left",
  initialFocus: ['[aria-current="page"]', "button"],
  items: "button",
});
const content = ref<HTMLElement>();
const tabSidebar = useTabSidebar({
  id: props.scope,
  title: props.title,
  icon: props.sidebarIcon,
  group: props.sidebarGroup,
  utility: true,
});
const visited = ref(new Set<string>());
const filtered = computed(() => filterSettingsSections(props.sections, query.value));
const groupedSections = computed(() => {
  const groups = [...new Set(filtered.value.map((section) => section.group))];
  return groups.map((group) => ({
    group,
    sections: filtered.value.filter((section) => section.group === group),
  }));
});
/** The section that owns the selected page, or the first one when nothing matches. */
const active = computed(
  () =>
    filtered.value.find(
      (section) =>
        section.id === props.selected || section.items?.some((item) => item.id === props.selected),
    ) ?? filtered.value[0],
);
const page = computed(() => settingsPageOf(active.value, props.selected));
const heading = computed(() => buildSettingsHeading(active.value, props.selected));

// Владелец вкладки решает, что попадёт в снапшот; сам workbench отдаёт текущий раздел и поиск.
useTabReadout(() =>
  props.read?.({
    section: page.value?.item?.id ?? active.value?.id ?? "",
    sectionTitle: heading.value?.title ?? "",
    query: query.value,
    visible: filtered.value.length,
  }),
);
watch(
  [active, page],
  ([section, current]) => {
    if (current?.item) visited.value.add(current.item.id);
    else if (section?.component) visited.value.add(section.id);
    void nextTick(() => {
      content.value?.scrollTo({ top: 0 });
      sidebar.value?.revealSelection();
    });
  },
  { immediate: true },
);
const commands = useCommandScope(props.scope, () => ({
  surface: "settings",
  section: props.selected || active.value?.id || "",
  query: query.value,
}));
registerSettingsCommands({
  commands,
  sections: () => props.sections,
  query,
  select: (id) => emit("select", id),
  focusSearch: () => (sidebarSearch.value ?? search.value)?.focus(),
  closeMenu: () => menu.close(),
  toggleMenu: () => menu.toggle(),
});
function selectSection(id: string) {
  commands.run("ide.settings.section.open", { id });
}
function filter(event: Event) {
  commands.run("ide.settings.search", { query: (event.target as HTMLInputElement).value });
}
</script>

<template>
  <section
    class="settings-workbench"
    :class="{ embedded, 'external-sidebar': tabSidebar.attached, 'theme-panel': !embedded }"
    :aria-label="title"
    @pointerdown="commands.scope.activate()"
  >
    <UiToolbar v-if="!tabSidebar.attached" as="header" class="toolbar" :gap="4" justify="between">
      <h1><ProjectorIcon name="settings-2" aria-hidden="true" />{{ title }}</h1>
      <UiInline class="search" justify="normal">
        <ProjectorIcon name="search" aria-hidden="true" />
        <UiControl
          ref="search"
          :value="query"
          type="search"
          placeholder="Поиск настроек…"
          aria-label="Поиск настроек"
          @input="filter"
          @keydown.esc.prevent="commands.run('ide.settings.search', { query: '' })"
        />
        <UiButton
          v-if="query"
          shape="icon"
          size="sm"
          aria-label="Очистить поиск"
          title="Очистить поиск"
          @click="commands.run('ide.settings.search', { query: '' })"
          ><ProjectorIcon name="x"
        /></UiButton>
      </UiInline>
    </UiToolbar>
    <Teleport v-if="tabSidebar.target.value" :to="tabSidebar.target.value">
      <div class="tab-sidebar-panel" @pointerdown="commands.scope.activate()">
        <UiSidebarHeader :title="title" :refresh="false">
          <template #actions>
            <UiButton
              shape="icon"
              size="sm"
              :title="`Закрыть «${title}»`"
              :aria-label="`Закрыть «${title}»`"
              @click="tabSidebar.close()"
            >
              <ProjectorIcon name="x" aria-hidden="true" />
            </UiButton>
          </template>
        </UiSidebarHeader>
        <UiSidebarSearch
          ref="sidebarSearch"
          :model-value="query"
          placeholder="Поиск настроек…"
          aria-label="Поиск настроек"
          @update:model-value="commands.run('ide.settings.search', { query: $event })"
        />
        <UiScrollArea class="tab-sidebar-scroll">
          <SettingsSidebar
            ref="sidebar"
            plain
            :groups="groupedSections"
            :selected="selected"
            :filtering="!!query.trim()"
            @select="selectSection"
          />
        </UiScrollArea>
      </div>
    </Teleport>
    <div v-if="!tabSidebar.attached" class="mobile-navigation">
      <button
        :ref="(element) => (menu.trigger.value = element as HTMLElement | undefined)"
        type="button"
        class="navigation-trigger"
        :aria-expanded="menu.open.value"
        :aria-controls="menu.id"
        @click="commands.run('ide.settings.navigation.toggle')"
      >
        <span
          ><small>Раздел настроек</small
          ><strong>{{ heading?.title ?? "Выбрать раздел" }}</strong></span
        >
        <ProjectorIcon name="chevron-down" aria-hidden="true" />
      </button>
    </div>
    <SettingsNavigationMenu
      v-if="!tabSidebar.attached"
      :menu="menu"
      :groups="groupedSections"
      :selected="selected"
      @select="selectSection"
    />
    <div class="layout">
      <SettingsSidebar
        v-if="!tabSidebar.attached"
        ref="sidebar"
        class="sidebar"
        :groups="groupedSections"
        :selected="selected"
        @select="selectSection"
      />
      <div ref="content" class="content">
        <div class="page">
          <SettingsSectionHeading v-if="heading" :heading="heading" />
          <template v-for="section in sections" :key="section.id">
            <UiControlScope
              v-if="section.component && visited.has(section.id)"
              v-show="page?.key === section.id"
              density="compact"
              class="section-body"
            >
              <component :is="section.component" v-bind="section.props" />
            </UiControlScope>
            <template v-for="item in settingsPageItems(section)" :key="item.id">
              <UiControlScope
                v-if="visited.has(item.id)"
                v-show="page?.key === item.id"
                density="compact"
                class="section-body"
              >
                <component :is="item.component" v-bind="item.props" />
              </UiControlScope>
            </template>
          </template>
          <SettingsPagesIndex
            v-if="active && page && !page.item && !active.component"
            class="section-body"
            :pages="settingsPageItems(active)"
            @open="commands.run('ide.settings.section.open', { id: $event })"
          />
          <div v-if="!active" class="empty">
            <ProjectorIcon name="search" aria-hidden="true" />
            <p>Настройки не найдены</p>
            <span>Попробуйте другое название или параметр.</span>
            <UiButton @click="commands.run('ide.settings.search', { query: '' })"
              >Сбросить поиск</UiButton
            >
          </div>
        </div>
        <div v-if="$slots.footer && active" class="footer">
          <div class="footer-inner"><slot name="footer" /></div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings-workbench {
  container-type: inline-size;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  overflow: hidden;
  font-size: var(--fs-sm);
}
[data-theme-effects] .settings-workbench {
  position: relative;
}
.settings-workbench.embedded {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  border: 0;
  border-radius: 0;
}
.embedded .toolbar {
  flex-shrink: 0;
}
.embedded .layout {
  flex: 1;
  height: auto;
  min-height: 0;
}
.embedded .sidebar,
.embedded .content {
  min-height: 0;
  overflow-y: auto;
}
.embedded .content {
  display: flex;
  flex-direction: column;
}
.embedded .section-body {
  width: 100%;
}
.toolbar {
  background: var(--theme-chrome, var(--bg-2));
}
h1 {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 500;
}
svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--muted);
}
.search {
  width: min(100%, 300px);
  padding-left: var(--sp-2);
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
}
.search:focus-within {
  border-color: var(--focus);
}
.search input {
  min-width: 0;
  min-height: var(--control-h-sm);
  border: 0;
  padding: var(--sp-1);
  font-size: var(--fs-xs);
}
.search input::-webkit-search-cancel-button {
  display: none;
}
.mobile-navigation {
  display: none;
}
.navigation-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: var(--sp-2) var(--sp-3);
  text-align: left;
}
.navigation-trigger span {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.navigation-trigger small {
  color: var(--muted);
  font-size: var(--fs-2xs);
}
.navigation-trigger strong {
  font-size: var(--fs-xs);
  font-weight: 500;
}
.layout {
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  min-height: 400px;
}
.external-sidebar .layout {
  grid-template-columns: minmax(0, 1fr);
}
.tab-sidebar-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.tab-sidebar-scroll {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.content {
  --page-pad: clamp(var(--sp-4), 4cqi, var(--sp-6));
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.page {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
  width: 100%;
  max-width: calc(980px + var(--page-pad) * 2);
  margin-inline: auto;
  padding: var(--page-pad);
}
.section-body {
  --ui-choice-space: var(--sp-2);
  --ui-hint-font-size: var(--fs-xs);
  --ui-section-margin: 0px;
  min-width: 0;
}
/* A page without its own UiSettingsGroup cards still gets one frame, so bare forms read as a card. */
.section-body:not(.pages-index, :has(.ui-settings-group)) {
  padding: var(--sp-5);
  border: 1px solid var(--line);
  border-radius: var(--r-lg);
  background: var(--theme-inset-background, var(--bg-2));
}
/* Панель действий (например, «Сохранить») закреплена внизу прокручиваемого содержимого */
.footer {
  position: sticky;
  bottom: 0;
  margin-top: auto;
  border-top: 1px solid var(--line);
  background: var(--bg-2);
  z-index: var(--z-sticky);
}
.footer-inner {
  max-width: calc(980px + var(--page-pad) * 2);
  margin-inline: auto;
  padding: var(--sp-3) var(--page-pad);
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-6) 0;
  text-align: center;
}
.empty p {
  margin: 0;
}
.empty span {
  color: var(--muted);
  font-size: var(--fs-xs);
}
@media (min-width: 701px) {
  .layout {
    height: calc(100dvh - 130px);
  }
  .sidebar,
  .content {
    overflow-y: auto;
  }
}
@media (max-width: 700px) {
  .search input {
    font-size: var(--fs-input);
  }
}
@container (max-width: 650px) {
  .toolbar {
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .search {
    width: 100%;
  }
  .layout {
    display: block;
    min-height: 0;
  }
  .mobile-navigation {
    display: block;
    background: var(--theme-chrome, var(--bg-2));
    border-bottom: 1px solid var(--line);
  }
  .sidebar {
    display: none;
  }
  .embedded .layout {
    display: flex;
    flex-direction: column;
  }
  .embedded .sidebar {
    flex-shrink: 0;
    overflow-y: hidden;
  }
  .embedded .content {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
}
</style>
