<script setup lang="ts">
import { computed, inject, ref } from "vue";
import ProjectorIcon from "../../../common/icons/ProjectorIcon.vue";
import UiButton from "../../../common/ui/UiButton.vue";
import UiIslandLabel from "../../../common/ui/UiIslandLabel.vue";
import UiPopupSurface from "../../../common/ui/UiPopupSurface.vue";
import { useCompactViewport } from "../../../common/utilities/compact-viewport.ts";
import { useSheetDismiss } from "../../../common/utilities/sheet-dismiss.ts";
import { zenMode } from "../../../common/utilities/zen-mode.ts";
import { ActivityIsland } from "../../agent/index.ts";
import { HubNavigation } from "../../hub/index.ts";
import { fullscreenAvailable, usePwa } from "../../pwa/index.ts";
import {
  DOCK_CELL_PREFIX,
  DOCK_CELLS,
  dockCellId,
  useDockCatalog,
  type DockItem,
} from "../lib/dock-items.ts";

/**
 * Мобильный лист инструментов и статуса: объединяет действия шапки и индикаторы нижней
 * строки из общего каталога `useDockCatalog` без влияния на сохранённую раскладку ПК.
 */
const props = withDefaults(defineProps<{ inbox?: boolean }>(), { inbox: true });
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ command: [id: string, args?: unknown] }>();

/** Раскладка блоков и меню скрытых элементов относятся к настольным панелям. */
const DESKTOP_ONLY_ACTIONS = new Set(["layout", "elements"]);

const compact = useCompactViewport();
const canFullscreen = fullscreenAvailable();
const { fullscreen } = usePwa();
const catalog = useDockCatalog();
const prefix = inject(DOCK_CELL_PREFIX, "dock");
const cells = inject(DOCK_CELLS);

const sheet = ref<InstanceType<typeof UiPopupSurface>>();
const sheetElement = computed(() => sheet.value?.element);
useSheetDismiss({
  element: sheetElement,
  enabled: compact,
  close: () => (open.value = false),
});

const available = computed(() => catalog.available(props.inbox));
const actionItems = computed(() =>
  available.value.filter((item) => item.action && !DESKTOP_ONLY_ACTIONS.has(item.action.id)),
);
const statusItems = computed(() => available.value.filter((item) => !item.action));

const ownedCells = new Map<string, HTMLElement>();
const cellRefs = new Map<string, (element: unknown) => void>();
function cellRef(item: string) {
  let callback = cellRefs.get(item);
  if (!callback) {
    callback = (element) => {
      if (!cells) return;
      if (element instanceof HTMLElement) {
        ownedCells.set(item, element);
        if (cells.value.get(item) === element) return;
        const next = new Map(cells.value);
        next.set(item, element);
        cells.value = next;
      } else {
        const owned = ownedCells.get(item);
        ownedCells.delete(item);
        if (owned && cells.value.get(item) === owned) {
          const next = new Map(cells.value);
          next.delete(item);
          cells.value = next;
        }
      }
    };
    cellRefs.set(item, callback);
  }
  return callback;
}

function close() {
  open.value = false;
}

function runAndClose(id: string, args?: unknown) {
  open.value = false;
  emit("command", id, args);
}

function onActionClick(event: MouseEvent, item: DockItem) {
  const row = event.currentTarget as HTMLElement | null;
  const target = event.target as HTMLElement | null;
  if (row && !target?.closest("button, a, [role='button']")) {
    row
      .querySelector<HTMLElement>(".dock-cell button, .dock-cell a, .dock-cell [role='button']")
      ?.click();
  }
  if (item.action?.command) open.value = false;
}
</script>

<template>
  <Teleport to="body">
    <button v-if="open" type="button" class="backdrop" aria-label="Закрыть меню" @click="close" />
    <UiPopupSurface
      v-if="open"
      ref="sheet"
      class="sheet mobile-sheet"
      border="strong"
      role="dialog"
      aria-label="Меню и индикаторы"
      @keydown.esc.stop="close"
    >
      <span v-if="compact" class="sheet-grabber" aria-hidden="true" />
      <div class="sheet-heading">
        <span>Меню</span>
        <div class="sheet-context">
          <HubNavigation scope-id="hub-navigation:mobile-sheet" />
          <ActivityIsland scope-id="activity:mobile-sheet" />
        </div>
        <UiButton
          shape="icon"
          size="sm"
          class="sheet-close"
          aria-label="Закрыть меню"
          @click="close"
        >
          <ProjectorIcon name="x" aria-hidden="true" />
        </UiButton>
      </div>

      <div class="sheet-body">
        <div class="mode-row" role="group" aria-label="Режим экрана">
          <button
            type="button"
            class="mode-btn"
            :class="{ active: zenMode }"
            :aria-pressed="zenMode"
            data-command="ide.workbench.zen.toggle"
            @click="runAndClose('ide.workbench.zen.toggle')"
          >
            <ProjectorIcon name="maximize-2" aria-hidden="true" />
            <span>Режим Zen</span>
          </button>
          <button
            v-if="canFullscreen"
            type="button"
            class="mode-btn"
            :class="{ active: fullscreen }"
            :aria-pressed="fullscreen"
            data-command="ide.workbench.fullscreen.toggle"
            @click="runAndClose('ide.workbench.fullscreen.toggle')"
          >
            <ProjectorIcon :name="fullscreen ? 'minimize' : 'maximize'" aria-hidden="true" />
            <span>{{ fullscreen ? "Выйти из полного экрана" : "На весь экран" }}</span>
          </button>
        </div>

        <template v-if="actionItems.length">
          <UiIslandLabel divided>Действия</UiIslandLabel>
          <div class="action-list" role="group" aria-label="Действия">
            <div
              v-for="item in actionItems"
              :key="item.id"
              class="action-row"
              :data-item="item.id"
              @click="onActionClick($event, item)"
            >
              <span
                :id="dockCellId(prefix, item.id)"
                :ref="cellRef(item.id)"
                class="dock-cell"
                :data-item="item.id"
              />
              <span class="action-title u-truncate">{{ item.title }}</span>
            </div>
          </div>
        </template>

        <template v-if="statusItems.length">
          <UiIslandLabel divided>Лимиты и статус</UiIslandLabel>
          <div class="status-grid" role="group" aria-label="Лимиты и статус">
            <span
              v-for="item in statusItems"
              :key="item.id"
              :id="dockCellId(prefix, item.id)"
              :ref="cellRef(item.id)"
              class="status-cell"
              :data-item="item.id"
            />
          </div>
        </template>
      </div>
    </UiPopupSurface>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-popover) - 2);
  background: color-mix(in srgb, var(--canvas) 45%, transparent);
}
.sheet {
  z-index: calc(var(--z-popover) - 1);
  display: flex;
  flex-direction: column;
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
  align-items: center;
  gap: var(--sp-2);
  min-height: 36px;
  padding-inline: var(--sp-1);
  color: var(--muted);
  font-size: var(--fs-sm);
}
.sheet-context {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  margin-left: auto;
  min-width: 0;
}
.sheet-close {
  flex-shrink: 0;
}
.sheet-body {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  min-height: 0;
  overflow: auto;
  padding-top: var(--sp-1);
}
.mode-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.mode-btn {
  display: inline-flex;
  flex: 1 1 140px;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  min-height: 38px;
  padding: var(--sp-1) var(--sp-3);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--text);
  font-size: var(--fs-xs);
}
.mode-btn.active {
  border-color: var(--focus);
  background: var(--active);
}
.mode-btn svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--muted);
}
.action-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.action-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-height: 40px;
  padding: var(--sp-1) var(--sp-2);
  border-radius: var(--r-md);
  cursor: pointer;
}
.action-row:active,
.action-row:hover {
  background: var(--hover);
}
.dock-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-height: 28px;
}
.dock-cell :deep(svg) {
  width: 15px;
  height: 15px;
}
.action-title {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: var(--fs-sm);
}
.status-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-1);
}
.status-cell {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 2px var(--sp-2);
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--bg-2);
  color: var(--muted);
  font-size: var(--fs-xs);
}
</style>
