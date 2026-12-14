import { expect, test } from "vite-plus/test";
import { ref } from "vue";
import { useLinkedTabSections } from "../modules/workspace/lib/linked-tab-sections.ts";

function setup(overrides = {}) {
  const activeKey = ref(overrides.activeKey ?? "file:a.ts");
  const section = ref(overrides.section ?? "files");
  const asideSection = ref(overrides.asideSection ?? "terminals");
  const leftCollapsed = ref(overrides.leftCollapsed ?? false);
  const rightCollapsed = ref(overrides.rightCollapsed ?? false);
  const sides = new Map(overrides.sides ?? []);
  const revealed = [];
  const closed = [];
  const removed = [];

  const linked = useLinkedTabSections({
    activeKey,
    section,
    asideSection,
    leftCollapsed,
    rightCollapsed,
    sideOf: (id) => sides.get(id) ?? "left",
    revealTab: (key) => {
      revealed.push(key);
      activeKey.value = key;
    },
    closeTab: async (key) => {
      closed.push(key);
    },
    onRemoved: (id, entry) => removed.push({ id, entry }),
  });

  return {
    linked,
    activeKey,
    section,
    asideSection,
    leftCollapsed,
    rightCollapsed,
    sides,
    revealed,
    closed,
    removed,
  };
}

test("bind registers linked section and activates it when its tab is already active", () => {
  const ctx = setup({ activeKey: "settings" });
  const unbind = ctx.linked.bind("settings", {
    id: "settings",
    title: "Настройки",
    icon: "settings",
    utility: true,
  });

  expect(ctx.linked.linkedSections.value).toHaveLength(1);
  expect(ctx.linked.linkedSections.value[0]).toMatchObject({
    id: "settings",
    title: "Настройки",
    icon: "settings",
    kind: "tab-sidebar",
    closable: true,
    utility: true,
    tabKey: "settings",
  });
  expect(ctx.section.value).toBe("settings");

  unbind();
  expect(ctx.linked.linkedSections.value).toHaveLength(0);
  expect(ctx.removed.map((item) => item.id)).toEqual(["settings"]);
});

test("tab activation activates linked section unless its sidebar is collapsed", () => {
  const ctx = setup({ activeKey: "file:a.ts", section: "git", leftCollapsed: true });
  ctx.linked.bind("settings", { id: "settings", title: "Настройки", icon: "settings" });

  ctx.activeKey.value = "settings";
  expect(ctx.section.value).toBe("git");

  ctx.leftCollapsed.value = false;
  ctx.activeKey.value = "file:a.ts";
  ctx.activeKey.value = "settings";
  expect(ctx.section.value).toBe("settings");
});

test("selecting a linked section or expanding it reveals the linked tab", () => {
  const ctx = setup({ activeKey: "file:a.ts", section: "git" });
  ctx.linked.bind("settings", { id: "settings", title: "Настройки", icon: "settings" });
  ctx.linked.bind("project", {
    id: "settings:project",
    title: "Настройки проекта",
    icon: "sliders-horizontal",
    group: "settings",
  });

  ctx.section.value = "settings:project";
  expect(ctx.revealed).toEqual(["project"]);
  expect(ctx.activeKey.value).toBe("project");

  ctx.leftCollapsed.value = true;
  ctx.activeKey.value = "file:a.ts";
  ctx.leftCollapsed.value = false;
  expect(ctx.revealed).toEqual(["project", "project"]);
  expect(ctx.activeKey.value).toBe("project");
});

test("closing linked section delegates to closeTab and supports right sidebar", () => {
  const ctx = setup({
    activeKey: "file:a.ts",
    asideSection: "terminals",
    sides: [["settings", "right"]],
  });
  ctx.linked.bind("settings", { id: "settings", title: "Настройки", icon: "settings" });

  ctx.activeKey.value = "settings";
  expect(ctx.asideSection.value).toBe("settings");
  expect(ctx.section.value).toBe("files");

  expect(ctx.linked.closeLinkedSection("unknown")).toBe(false);
  expect(ctx.linked.closeLinkedSection("settings")).toBe(true);
  expect(ctx.closed).toEqual(["settings"]);
});
