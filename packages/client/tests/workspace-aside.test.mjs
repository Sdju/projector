import { expect, test } from "vite-plus/test";
import { effectScope, ref } from "vue";
import { createSidebarRegistry } from "../modules/workspace-api/sidebar.ts";
import { useWorkspaceAside } from "../modules/workspace/lib/aside-panels.ts";

function setup({
  mobile = false,
  enabled = true,
  sections = [{ id: "terminals", title: "Терминалы" }],
} = {}) {
  const commands = new Map();
  const registry = createSidebarRegistry(() => true, sections);
  const mobileRef = ref(mobile);
  const enabledRef = ref(enabled);
  const scope = effectScope();
  let refreshes = 0;
  const state = scope.run(() =>
    useWorkspaceAside({
      registry,
      mobile: mobileRef,
      enabled: () => enabledRef.value,
      register: (id, title, run, isEnabled) =>
        commands.set(id, { id, title, run, enabled: isEnabled }),
      refresh: () => ++refreshes,
    }),
  );
  return {
    state,
    commands,
    mobileRef,
    enabledRef,
    refreshes: () => refreshes,
    scope,
  };
}

test("the right rail is a setting: it toggles its panel and follows the project override", () => {
  const f = setup();
  try {
    expect(f.state.visible.value).toBe(true);
    expect(f.state.hidden.value).toBe(false);
    expect(f.state.section.value).toBe("terminals");
    const toggle = f.commands.get("ide.workbench.aside.toggle");
    expect(toggle.enabled()).toBe(true);
    toggle.run();
    expect(f.state.hidden.value).toBe(true);
    toggle.run();
    expect(f.state.hidden.value).toBe(false);
    f.enabledRef.value = false;
    expect(f.state.visible.value).toBe(false);
    expect(toggle.enabled()).toBe(false);
  } finally {
    f.scope.stop();
  }
});

test("sections open by id and close only while selected", () => {
  const f = setup({
    sections: [
      { id: "terminals", title: "Терминалы" },
      { id: "extra", title: "Ещё" },
    ],
  });
  try {
    const show = f.commands.get("ide.workbench.aside.section.show");
    const close = f.commands.get("ide.workbench.aside.section.close");
    show.run({ section: "extra" });
    expect(f.state.section.value).toBe("extra");
    expect(f.state.hidden.value).toBe(false);
    expect(() => show.run({ section: "missing" })).toThrow("section");
    close.run({ section: "terminals" });
    expect(f.state.hidden.value).toBe(false);
    close.run({ section: "extra" });
    expect(f.state.hidden.value).toBe(true);
  } finally {
    f.scope.stop();
  }
});

test("refresh works only for an open panel; narrow screens keep terminals in the dock", () => {
  const f = setup();
  try {
    const refresh = f.commands.get("ide.workbench.aside.refresh");
    expect(refresh.enabled()).toBe(true);
    refresh.run();
    expect(f.refreshes()).toBe(1);
    f.commands.get("ide.workbench.aside.toggle").run();
    expect(refresh.enabled()).toBe(false);
    f.mobileRef.value = true;
    expect(f.state.visible.value).toBe(false);
    expect(f.commands.get("ide.workbench.aside.toggle").enabled()).toBe(false);
  } finally {
    f.scope.stop();
  }
});

test("mobile sidebar merges non-terminal right-bar sections and resets cleanly on desktop", async () => {
  const { nextTick } = await import("vue");
  const { useWorkspaceSidebarLayout } = await import("../modules/workspace/lib/sidebar-layout.ts");
  const left = ref(
    createSidebarRegistry(
      () => true,
      [
        { id: "files", title: "Файлы" },
        { id: "git", title: "Git" },
      ],
    ),
  );
  const aside = createSidebarRegistry(
    () => true,
    [
      { id: "terminals", title: "Терминалы" },
      { id: "trajectory", title: "Траектория" },
    ],
  );
  const mobile = ref(false);
  const section = ref("files");
  const asideSection = ref("terminals");
  const commands = new Map();
  let sidebarOpens = 0;
  const scope = effectScope();
  try {
    const state = scope.run(() =>
      useWorkspaceSidebarLayout({
        projectId: () => "p1",
        sections: left,
        asideRegistry: aside,
        section,
        asideSection,
        showSidebar: () => ++sidebarOpens,
        showAside: () => {},
        rightAvailable: () => !mobile.value,
        includeAsideOnLeft: () => mobile.value,
        canTransfer: () => !mobile.value,
        register: (id, _title, run, enabled) => commands.set(id, { run, enabled }),
      }),
    );

    expect(state.leftSidebarSections.value.list().map((item) => item.id)).toStrictEqual([
      "files",
      "git",
    ]);

    mobile.value = true;
    expect(state.leftSidebarSections.value.list().map((item) => item.id)).toStrictEqual([
      "files",
      "git",
      "trajectory",
    ]);
    expect(state.layout.sideOf("trajectory")).toBe("left");

    commands.get("ide.workbench.section.show").run({ section: "trajectory" });
    expect(section.value).toBe("trajectory");
    expect(sidebarOpens).toBe(1);

    mobile.value = false;
    await nextTick();
    expect(section.value).toBe("files");
  } finally {
    scope.stop();
  }
});

test("mobile menu command toggles the sheet and closes on surface switch or desktop resize", async () => {
  const { nextTick } = await import("vue");
  const { registerMobileCommands } = await import("../modules/workspace/lib/mobile-surfaces.ts");
  const commands = new Map();
  const editorCommands = {
    scope: {
      registerCommand: (cmd) => commands.set(cmd.id, cmd),
    },
  };
  const mobile = ref(false);
  const surface = ref("editor");
  const menuOpen = ref(false);
  const activeKey = ref();
  const restoringSession = ref(false);
  const scope = effectScope();
  try {
    scope.run(() =>
      registerMobileCommands({
        editorCommands,
        capabilities: { terminals: true },
        surface,
        menuOpen,
        mobile,
        activeKey,
        focusedPanel: () => undefined,
        restoringSession,
      }),
    );
    const toggle = commands.get("ide.workbench.mobile.menu.toggle");
    const showSurface = commands.get("ide.workbench.mobile.surface.show");
    expect(toggle.enabled()).toBe(false);

    mobile.value = true;
    await nextTick();
    expect(toggle.enabled()).toBe(true);
    toggle.run();
    expect(menuOpen.value).toBe(true);
    toggle.run({ on: false });
    expect(menuOpen.value).toBe(false);
    toggle.run({ on: true });
    expect(menuOpen.value).toBe(true);

    showSurface.run({ surface: "terminal" });
    expect(surface.value).toBe("terminal");
    expect(menuOpen.value).toBe(false);

    toggle.run({ on: true });
    mobile.value = false;
    await nextTick();
    expect(menuOpen.value).toBe(false);
  } finally {
    scope.stop();
  }
});
