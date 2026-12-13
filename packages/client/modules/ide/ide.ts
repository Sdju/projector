import { inject, onBeforeUnmount, onMounted, provide, ref, type InjectionKey, type Ref } from "vue";
import {
  createCommandService,
  defaultKeybindings,
  parseKeybindings,
  type Keybinding,
  paletteCommands,
  type PaletteCommand,
} from "@ai-projector/core/modules/ide/index.ts";
import { commandHostKey } from "../../common/utilities/commands.ts";
import { fullscreenAvailable, installApp, toggleFullscreen, usePwa } from "../pwa/index.ts";
import { toggleZenMode, zenAvailable } from "../../common/utilities/zen-mode.ts";
import { appearanceFonts, applyAppearanceFonts, saveAppearanceFonts } from "../appearance/index.ts";
import { commandArgs, type CommandHost } from "../../common/utilities/commands.ts";
import { reportError as showError } from "../../common/utilities/notice.ts";
import {
  clampAppearanceFont,
  type AppearanceFonts,
} from "@ai-projector/core/modules/appearance/index.ts";
import { listenIdeCommands } from "./command-bridge.ts";
import { createPageReload } from "./reload.ts";
import { registerWidgetCommands } from "../widget-runtime/index.ts";
interface PaletteSession {
  commands: PaletteCommand[];
  trigger: HTMLElement | null;
}
const ideKey: InjectionKey<{
  api: ReturnType<typeof createCommandService> & {
    reloadKeybindings: () => Promise<{
      path: string;
      bindings: Keybinding[];
    }>;
    saveKeybindings: (bindings: unknown) => Promise<unknown>;
  };
  revision: Ref<number>;
  palette: Ref<PaletteSession | null>;
  reportError: CommandHost["reportError"];
}> = Symbol("ide");
export function useIdeCommands() {
  const host = inject(ideKey);
  if (!host) throw new Error("IDE SDK unavailable");
  return host;
}
/** The IDE SDK when the page has one; content that only links out stays usable without it. */
export function useOptionalIdeCommands() {
  return inject(ideKey, undefined);
}
export function provideIdeCommands() {
  const sdk = createCommandService(defaultKeybindings);
  const revision = ref(0);
  const palette = ref<PaletteSession | null>(null);
  const reportError: CommandHost["reportError"] = (value, context) => {
    const text =
      value instanceof Error
        ? value.message
        : typeof value === "string"
          ? value
          : "Не удалось выполнить команду";
    showError(text, undefined, undefined, { hint: context?.title });
  };
  const workbench = sdk.createScope("workbench", () => ({ surface: "workbench" }));
  registerWidgetCommands(workbench);
  const { canInstall } = usePwa();
  const pageReload = createPageReload(reportError, () => revision.value++);
  workbench.registerCommand({
    id: "ide.workbench.pwa.install",
    title: "Установить Projector как приложение",
    description:
      "Открывает системное предложение установки: иконка в меню приложений и отдельное окно без адресной строки. Доступно, когда браузер предложил установку; в dev service worker и офлайн-кеш не включаются.",
    enabled: () => canInstall.value,
    run: () => installApp(),
  });
  workbench.registerCommand({
    id: "ide.workbench.fullscreen.toggle",
    title: "Полноэкранный режим",
    description:
      "Скрывает интерфейс браузера и освобождает весь экран под рабочую область; на телефоне это заменяет установленное приложение. Выход — повторный вызов или Esc.",
    enabled: () => fullscreenAvailable(),
    run: () => toggleFullscreen(),
  });
  workbench.registerCommand({
    id: "ide.workbench.zen.toggle",
    title: "Режим Zen",
    description:
      "Разворачивает активный блок на всё окно и скрывает боковые панели, шапку, строку состояния и служебные элементы чата (панель отправки, футеры, детали работы и фоновую активность). Выход — повторный вызов, Esc или кнопка в углу.",
    arguments: {
      on: "boolean (необязательно): true — включить, false — выключить; без аргумента переключает",
    },
    enabled: () => zenAvailable.value,
    run: (value) => {
      const { on } = commandArgs(value);
      if (on !== undefined && typeof on !== "boolean") throw new Error("on должен быть boolean");
      return { zen: toggleZenMode(on) };
    },
  });
  workbench.registerCommand({
    id: "ide.workbench.pages.reload",
    title: "Перезагрузить открытые страницы Projector",
    description:
      "Обновляет все открытые страницы Projector на текущем адресе. Несохранённые изменения используют обычное подтверждение страницы.",
    enabled: () => !pageReload.isBusy(),
    run: () => pageReload.reloadPages(),
  });
  workbench.registerCommand({
    id: "ide.workbench.server.restart",
    title: "Перезапустить сервер и открытые страницы",
    description:
      "Запрашивает подтверждение, завершает терминалы и дочерние процессы, перезапускает сервер Projector и обновляет все открытые страницы после запуска нового процесса.",
    enabled: () => !pageReload.isBusy(),
    run: () => pageReload.restartServer(),
  });
  workbench.registerCommand({
    id: "ide.workbench.server.mode.dev",
    title: "Переключить сервер в режим dev (HMR)",
    description:
      "Перезапускает Projector через vp dev с горячей заменой модулей. Запрашивает подтверждение, завершает терминалы и дочерние процессы, затем обновляет все открытые страницы.",
    enabled: () => pageReload.canSwitchMode("dev"),
    run: () => pageReload.switchMode("dev"),
  });
  workbench.registerCommand({
    id: "ide.workbench.server.mode.prod",
    title: "Переключить сервер в режим prod (сборка)",
    description:
      "Собирает фронтенд (vp build) и перезапускает Projector на собственном Node-сервере. Изменения кода после этого не применяются без повторного переключения. Запрашивает подтверждение, завершает терминалы и дочерние процессы, затем обновляет все открытые страницы.",
    enabled: () => pageReload.canSwitchMode("prod"),
    run: () => pageReload.switchMode("prod"),
  });
  workbench.registerCommand({
    id: "ide.workbench.server.network.lan",
    title: "Открыть Projector для локальной сети",
    description:
      "Переключает сервер на все сетевые интерфейсы, чтобы управлять Projector с телефона или другой машины. Пароль доступа задаётся в настройках. Перезапускает сервер и завершает терминалы.",
    enabled: () => pageReload.canSwitchNetwork("lan"),
    run: () => pageReload.switchNetwork("lan"),
  });
  workbench.registerCommand({
    id: "ide.workbench.server.network.local",
    title: "Ограничить Projector только локально",
    description:
      "Возвращает сервер на localhost и закрывает доступ из локальной сети. Перезапускает сервер и завершает терминалы.",
    enabled: () => pageReload.canSwitchNetwork("local"),
    run: () => pageReload.switchNetwork("local"),
  });
  workbench.registerCommand({
    id: "ide.workbench.file.quickOpen",
    title: "Быстро открыть файл",
    palette: false,
    enabled: () => !!quickOpenScope(),
    run: (args) => {
      const scope = quickOpenScope();
      if (scope) return sdk.executeCommand("ide.workbench.file.quickOpen", args, { scope });
    },
  });
  function quickOpenScope() {
    const scopes = sdk.getScopes();
    const project = scopes.find((scope) => scope.id === sdk.getActiveScope())?.context.projectId;
    const editors = scopes.filter(
      (scope) =>
        scope.context.surface === "editor" && (!project || scope.context.projectId === project),
    );
    if (
      editors.length === 1 &&
      sdk.describeCommand(editors[0]!.id, "ide.workbench.file.quickOpen")?.enabled
    )
      return editors[0]!.id;
  }
  workbench.registerCommand({
    id: "ide.workbench.commandPalette.open",
    title: "Открыть командный центр",
    enabled: () => !!palette.value || !document.querySelector("dialog[open]"),
    run: async () => {
      if (palette.value) return;
      // Актуальный режим сервера нужен до снимка списка команд.
      await pageReload.refreshMode();
      if (palette.value) return;
      palette.value = {
        commands: paletteCommands(sdk.getCommands(), sdk.getScopes(), sdk.getActiveScope()),
        trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      };
    },
  });
  workbench.registerCommand({
    id: "ide.appearance.fonts.set",
    title: "Задать размер шрифта контента",
    description:
      "Меняет базовый кегль текста в чате агента, редакторе кода или терминале в оформлении. Это не масштаб интерфейса: передайте одно или несколько полей chat, editor, terminal — целые px от 11 до 20.",
    arguments: {
      chat: "number?: размер текста сообщений чата",
      editor: "number?: размер шрифта редактора кода",
      terminal: "number?: размер шрифта терминала",
    },
    run: async (value) => {
      const args = commandArgs(value);
      const patch: Partial<AppearanceFonts> = {};
      for (const key of ["chat", "editor", "terminal"] as const) {
        if (args[key] === undefined) continue;
        patch[key] = clampAppearanceFont(args[key], appearanceFonts.value[key]);
      }
      if (!Object.keys(patch).length)
        throw new Error("Укажите chat, editor или terminal (11–20 px)");
      const previous = { ...appearanceFonts.value };
      applyAppearanceFonts({ ...appearanceFonts.value, ...patch });
      try {
        return await saveAppearanceFonts(patch);
      } catch (error) {
        applyAppearanceFonts(previous);
        throw error;
      }
    },
  });
  function globalKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || (document.querySelector("dialog[open]") && !palette.value))
      return;
    const target = event.target;
    const inputFocus =
      target instanceof Element &&
      !!target.closest('input,textarea,select,[contenteditable="true"]');
    const binding = workbench.resolveKeybinding(event, inputFocus);
    if (!binding) return;
    event.preventDefault();
    event.stopPropagation();
    // Calling this scope explicitly preserves the originating workspace scope.
    const title = workbench.describe(binding.command, binding.args)?.title;
    void workbench.executeCommand(binding.command, binding.args).catch((error) => {
      reportError(error, { command: binding.command, title });
    });
  }
  const stopIdeCommands = listenIdeCommands(sdk);
  onMounted(() => {
    window.addEventListener("keydown", globalKeydown, true);
    void pageReload.refreshMode();
  });
  const unsubscribe = sdk.subscribe(() => revision.value++);
  provide(commandHostKey, {
    revision,
    createScope: sdk.createScope,
    describeCommand: sdk.describeCommand,
    executeCommand: sdk.executeCommand,
    reportError,
  });
  async function reloadKeybindings() {
    const response = await fetch("/api/ide/keybindings");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось загрузить привязки клавиш");
    sdk.setKeybindings(data.bindings);
    return data;
  }
  async function saveKeybindings(bindings: unknown) {
    // Validate before writing; update the live resolver only after persistence succeeds.
    const validated = parseKeybindings(bindings);
    const response = await fetch("/api/ide/keybindings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bindings: validated }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось сохранить привязки клавиш");
    sdk.setKeybindings(data.bindings);
    return data;
  }
  const api = { ...sdk, reloadKeybindings, saveKeybindings };
  provide(ideKey, { api, revision, palette, reportError });
  const browser = window as unknown as { projector?: { ide?: typeof api } };
  const previous = browser.projector?.ide;
  browser.projector ??= {};
  browser.projector.ide = api;
  void reloadKeybindings().catch(reportError);
  onBeforeUnmount(() => {
    stopIdeCommands();
    pageReload.dispose();
    unsubscribe();
    window.removeEventListener("keydown", globalKeydown, true);
    workbench.dispose();
    if (browser.projector?.ide === api) browser.projector.ide = previous;
  });
  return { api };
}
