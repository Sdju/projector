import { computed, shallowRef, watch, type Ref } from "vue";
import {
  extendSidebarRegistry,
  groupSidebar,
  type SidebarRegistry,
} from "../../workspace-api/index.ts";
import { commandArgs } from "../../ui/commands/index.ts";
import type { RegisterWorkspaceCommand } from "./right-panel.ts";
import { useHiddenActions } from "./hidden-actions.ts";
import { reorderVisible, updateActionOrders, useActionOrder } from "./action-order.ts";
import { computeSidebarGroupMove, type SidebarAlign, type SidebarSide } from "./sidebar-move.ts";

export type { SidebarAlign, SidebarSide } from "./sidebar-move.ts";

interface SidebarMove {
  from: string;
  side?: SidebarSide;
  align?: SidebarAlign;
  to?: string;
  after?: boolean;
}

function createSidebarLayout(options: {
  projectId: () => string;
  left: SidebarRegistry;
  right: SidebarRegistry;
  rightAvailable: () => boolean;
  includeAsideOnLeft?: () => boolean;
  canTransfer: () => boolean;
}) {
  const legacy = useActionOrder("sidebar");
  const saved = useActionOrder(() => `sidebar-layout:${options.projectId()}`);
  const alignment = useActionOrder(() => `sidebar-align:${options.projectId()}`);
  const visibility = useHiddenActions();
  const visible = (group: { members: string[] }) =>
    group.members.some((id) => !visibility.hidden.value.includes(`sidebar:${id}`));
  const drag = shallowRef<{ id: string; side: SidebarSide }>();
  const groups = computed(() =>
    groupSidebar([...options.left.list(), ...options.right.list()]).map(([root, ...children]) => ({
      id: root!.id,
      utility: !!root!.utility,
      members: [root!, ...children].map((item) => item.id),
    })),
  );
  const groupOf = (id: string) => groups.value.find((group) => group.members.includes(id));
  const alignOf = (id: string): SidebarAlign => {
    const group = groupOf(id);
    if (!group) return "end";
    const end = alignment.order.value.includes(`end:${group.id}`);
    const start = alignment.order.value.includes(`start:${group.id}`);
    return end ? "end" : start ? "start" : group.utility ? "end" : "start";
  };
  async function align(id: string, value: SidebarAlign) {
    const group = groupOf(id);
    if (!group) return;
    await alignment.update((order) => {
      const ids = order.filter(
        (entry) => entry !== `start:${group.id}` && entry !== `end:${group.id}`,
      );
      return [...ids, `${value}:${group.id}`];
    });
  }
  const entry = (side: SidebarSide, id: string) => `${side}:${id}`;
  function assigned(id: string, order = saved.order.value): SidebarSide {
    if (order.includes(entry("right", id))) return "right";
    if (order.includes(entry("left", id))) return "left";
    return options.right.has(id) ? "right" : "left";
  }
  function sideOf(id: string): SidebarSide {
    const root = groupOf(id)?.id ?? id;
    if (!options.rightAvailable()) {
      if (options.left.has(root)) return "left";
      return options.includeAsideOnLeft?.() ? "left" : "right";
    }
    return assigned(root);
  }
  function sort<T extends { id: string }>(items: T[]) {
    const ordered = legacy.sort(items, (item) => item.id);
    return saved.sort(ordered, (item) => entry(assigned(item.id), item.id));
  }
  function canMove(from: string, side: SidebarSide, to?: string, targetAlign?: SidebarAlign) {
    const source = groupOf(from);
    if (!source || !visible(source)) return false;
    const cross = sideOf(from) !== side;
    if (cross && !options.canTransfer()) return false;
    if (!to) return cross || (targetAlign !== undefined && alignOf(source.id) !== targetAlign);
    const target = groupOf(to);
    if (!target || !visible(target) || source === target || sideOf(to) !== side) return false;
    // A fallback rail can show both sets, but reordering it must retain their desktop sides.
    return options.rightAvailable() || assigned(source.id) === assigned(target.id);
  }
  async function move({
    from,
    side: requestedSide,
    align: requestedAlign,
    to,
    after,
  }: SidebarMove): Promise<boolean> {
    let transferred = false;
    try {
      await updateActionOrders((current) => {
        const projectId = options.projectId();
        const layoutScope = `sidebar-layout:${projectId}`;
        const alignScope = `sidebar-align:${projectId}`;
        const savedOrder = current[layoutScope] ?? [];
        const alignOrder = current[alignScope] ?? [];
        const legacyOrder = current.sidebar ?? [];
        const side = requestedSide ?? sideOf(from);
        const target = to ? groupOf(to) : undefined;
        const targetAlign = requestedAlign ?? (target ? alignOf(target.id) : alignOf(from));
        if (!canMove(from, side, to, targetAlign)) return;
        const source = groupOf(from)!;
        const cross = sideOf(from) !== side;
        const alignChanged = alignOf(source.id) !== targetAlign;
        if (!cross && !alignChanged && target && !savedOrder.length) {
          const all = sort(groups.value.filter((group) => sideOf(group.id) === side));
          const visibleIds = all
            .filter((group) => visible(group) && alignOf(group.id) === targetAlign)
            .map((group) => group.id);
          if (
            source.id === target.id ||
            !visibleIds.includes(source.id) ||
            !visibleIds.includes(target.id)
          )
            return;
          const merged = [...new Set([...legacyOrder, ...all.map((group) => group.id)])];
          return [
            {
              scope: "sidebar",
              ids: reorderVisible(merged, visibleIds, source.id, target.id, !!after),
            },
          ];
        }
        if (!cross && !target && !alignChanged) return;
        const next = computeSidebarGroupMove({
          groups: groups.value,
          defaultSide: (id) => (options.right.has(id) ? "right" : "left"),
          savedOrder,
          alignOrder,
          legacyOrder,
          visibleIds: new Set(groups.value.filter(visible).map((group) => group.id)),
          sourceId: source.id,
          destination: cross ? side : assigned(source.id, savedOrder),
          targetAlign,
          targetId: target?.id,
          after,
        });
        const updates: Array<{ scope: string; ids: string[] }> = [];
        if (cross || target) updates.push({ scope: layoutScope, ids: next.saved });
        if (alignChanged) updates.push({ scope: alignScope, ids: next.align });
        transferred = cross;
        return updates;
      });
    } catch {
      return false;
    }
    return transferred;
  }
  return {
    drag,
    sideOf,
    sort,
    canMove,
    move,
    alignOf,
    align,
    canAlign: (id: string) => !!groupOf(id),
  };
}

export type SidebarLayout = ReturnType<typeof createSidebarLayout>;

export function useWorkspaceSidebarLayout(options: {
  projectId: () => string;
  sections: Ref<SidebarRegistry>;
  asideRegistry: SidebarRegistry;
  section: Ref<string>;
  asideSection: Ref<string>;
  showSidebar: () => void;
  showAside: () => void;
  rightAvailable: () => boolean;
  includeAsideOnLeft?: () => boolean;
  canTransfer: () => boolean;
  register: RegisterWorkspaceCommand;
}) {
  const { sections, asideRegistry, section, asideSection } = options;
  const layout = createSidebarLayout({
    projectId: options.projectId,
    left: {
      list: () => sections.value.list(),
      has: (id) => sections.value.has(id),
      get: (id) => sections.value.get(id),
    },
    right: asideRegistry,
    rightAvailable: options.rightAvailable,
    includeAsideOnLeft: options.includeAsideOnLeft,
    canTransfer: options.canTransfer,
  });
  const movedSections = computed(() =>
    sections.value.list().filter((type) => layout.sideOf(type.id) === "right"),
  );
  const movedToLeft = computed(() =>
    asideRegistry.list().filter((type) => layout.sideOf(type.id) === "left"),
  );
  const rightSections = extendSidebarRegistry(asideRegistry, () => movedSections.value);
  /** На узком экране правая полоса скрыта: её разделы (кроме терминалов) доступны в общем списке слева. */
  const leftSidebarSections = computed<SidebarRegistry>(() =>
    options.includeAsideOnLeft?.()
      ? extendSidebarRegistry(sections.value, () =>
          asideRegistry.list().filter((type) => type.id !== "terminals"),
        )
      : extendSidebarRegistry(sections.value, () => movedToLeft.value),
  );
  const leftSections = computed(() =>
    leftSidebarSections.value.list().filter((type) => layout.sideOf(type.id) === "left"),
  );
  const activeRightSections = computed(() =>
    rightSections.list().filter((type) => layout.sideOf(type.id) === "right"),
  );
  watch([leftSections, section], ([types, selected]) => {
    if (!types.some((type) => type.id === selected))
      section.value = types.find((type) => type.id === "files")?.id ?? types[0]?.id ?? "";
  });
  watch([activeRightSections, asideSection], ([types, selected]) => {
    if (!types.some((type) => type.id === selected)) asideSection.value = types[0]?.id ?? "";
  });
  function showSection(id: string) {
    if (layout.sideOf(id) === "right") {
      asideSection.value = id;
      options.showAside();
    } else {
      section.value = id;
      options.showSidebar();
    }
  }
  options.register(
    "ide.workbench.section.show",
    "Открыть раздел боковой панели",
    (value) => {
      const id = commandArgs(value).section;
      if (typeof id !== "string" || !leftSidebarSections.value.has(id))
        throw new Error(
          `section: ${leftSidebarSections.value
            .list()
            .map((type) => type.id)
            .join(", ")}`,
        );
      showSection(id);
    },
    () => true,
    undefined,
    {
      description:
        "Переключает боковую панель на раздел проекта (файлы, поиск, Git и другие, если они есть у проекта) и показывает её.",
      arguments: { section: "Идентификатор раздела: files, search, git, docker, issues и т. д." },
    },
  );
  options.register(
    "ide.workbench.section.move",
    "Переместить раздел боковой панели",
    async (value) => {
      const { from, side, align, to, after } = commandArgs(value);
      if (
        typeof from !== "string" ||
        (side !== undefined && side !== "left" && side !== "right") ||
        (align !== undefined && align !== "start" && align !== "end") ||
        (to !== undefined && typeof to !== "string") ||
        (after !== undefined && typeof after !== "boolean") ||
        (side === undefined && align === undefined && to === undefined)
      )
        throw new Error("Укажите from и сторону, выравнивание или соседний раздел");
      if (await layout.move({ from, side, align, to, after })) showSection(from);
    },
    () => true,
    undefined,
    {
      description:
        "Меняет сторону, выравнивание или порядок группы разделов и сохраняет раскладку.",
      arguments: {
        from: "Идентификатор перемещаемого раздела",
        side: "Сторона назначения (left или right). Без стороны сортирует текущую панель.",
        align: "Выравнивание назначения: start (сверху) или end (снизу).",
        to: "Идентификатор соседней группы. Без него переносит в конец.",
        after: "Поместить после соседней группы",
      },
    },
  );
  options.register(
    "ide.workbench.section.align",
    "Выравнять раздел боковой панели",
    async (value) => {
      const { section, align } = commandArgs(value);
      if (
        typeof section !== "string" ||
        (align !== "start" && align !== "end") ||
        !layout.canAlign(section)
      )
        throw new Error("Укажите section и align: start или end");
      await layout.align(section, align);
    },
    () => true,
    undefined,
    {
      description: "Переносит группу разделов в верхнюю или нижнюю часть вертикальной панели.",
      arguments: {
        section: "Идентификатор раздела",
        align: "start (сверху) или end (снизу)",
      },
    },
  );
  const visibility = useHiddenActions();
  options.register(
    "ide.workbench.section.visibility.set",
    "Изменить видимость раздела",
    async (value) => {
      const { section: id, visible } = commandArgs(value);
      if (typeof id !== "string" || typeof visible !== "boolean")
        throw new Error("Укажите section и visible");
      await visibility.setHidden(`sidebar:${id}`, !visible);
    },
    () => true,
    undefined,
    {
      description: "Скрывает кнопку раздела или возвращает её на боковую панель.",
      arguments: {
        section: "string: идентификатор раздела",
        visible: "boolean: показывать кнопку",
      },
    },
  );
  return { layout, movedSections, leftSidebarSections, rightSections, showSection };
}

/** Собирает список всех разделов боковых панелей для меню видимости элементов дока. */
export function collectSidebarElements(options: {
  sections: SidebarRegistry;
  asideRegistry: SidebarRegistry;
  asideVisible: boolean;
  leftViews: Record<string, { icon: string } | undefined>;
  asideViews: Record<string, { icon: string } | undefined>;
  projectSettings: boolean;
}) {
  const result: Array<{ id: string; title: string; icon: string; command?: string }> = [];
  const seen = new Set<string>();
  const add = (registry: SidebarRegistry, views: Record<string, { icon: string } | undefined>) => {
    for (const type of registry.list()) {
      const view = views[type.kind ?? type.id];
      if (!view || seen.has(type.id)) continue;
      seen.add(type.id);
      result.push({
        id: type.id,
        title: type.title,
        icon: type.icon ?? view.icon,
        command: type.command,
      });
    }
  };
  add(options.sections, options.leftViews);
  if (options.asideVisible) add(options.asideRegistry, options.asideViews);
  if (options.projectSettings) {
    result.push({
      id: "project-settings",
      title: "Настройки проекта",
      icon: "sliders-horizontal",
      command: "ide.workbench.project.settings.open",
    });
  }
  return result;
}
