import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId } from "vue";
import {
  commandArgs,
  optionalStringArg,
  useCommandScope,
} from "../../common/utilities/commands.ts";
import { pickFolder } from "../project/index.ts";
import {
  appearanceThemes,
  applyAppearance,
  currentAppearance,
  setAppearanceThemes,
} from "../appearance/index.ts";
import { refreshClientAgents } from "../agents-integration/catalog/index.ts";
import { refreshPluginRuntime, runtimeIssues } from "../plugin-runtime/index.ts";
import { fetchPlugins, pluginAction, saveAppearance, type PluginCatalog } from "./client.ts";
import { usePluginMarketplace } from "./marketplace.ts";
import { usePluginSourcePreview } from "./preview.ts";
import { registerPluginSettingsCommands } from "./settings-commands.ts";
import { registerPluginSourceCommands } from "./source-commands.ts";
import {
  defaultPluginPageTab,
  filterPlugins,
  isPluginKindFilter,
  isPluginPageTab,
  isThemeModeFilter,
  pluginSummary,
  type PluginKindFilter,
  type PluginPageTab,
  type ThemeModeFilter,
} from "./kinds.ts";

export function usePluginSettings() {
  const catalog = shallowRef<PluginCatalog>();
  const selectedId = ref("");
  const query = ref("");
  const kind = ref<PluginKindFilter>("all");
  const mode = ref<ThemeModeFilter>("all");
  const pageTab = ref<PluginPageTab>("features");
  const installPath = ref("");
  const installSource = ref("");
  const marketplace = usePluginMarketplace();
  const busy = ref(false);
  const error = ref("");
  const status = ref("");
  let disposed = false;

  const selected = computed(() =>
    catalog.value?.plugins.find((item) => item.id === selectedId.value),
  );
  const runtimeDiagnostics = computed(() =>
    selectedId.value
      ? runtimeIssues.value.filter((issue) => issue.plugin === selectedId.value)
      : [],
  );
  const filtered = computed(() =>
    filterPlugins(catalog.value?.plugins ?? [], query.value, kind.value, mode.value),
  );
  const summary = computed(() => pluginSummary(catalog.value?.plugins ?? []));
  const commands = useCommandScope(`plugins:settings:${useId()}`, () => ({
    surface: "plugins",
    view: "settings",
    page: selectedId.value ? "package" : "catalog",
    tab: selectedId.value ? pageTab.value : "",
    plugin: selectedId.value,
    query: query.value,
    kind: kind.value,
    mode: mode.value,
    ready: !!catalog.value,
    busy: busy.value,
  }));
  const preview = usePluginSourcePreview(commands.scope, marketplace);

  function accept(next: PluginCatalog) {
    if (disposed) return;
    catalog.value = next;
    const pluginThemeIds = new Set(next.availableThemes.map(({ id }) => id));
    setAppearanceThemes([
      ...next.availableThemes,
      ...appearanceThemes().value.filter(
        (theme) => theme.source === "file" && !pluginThemeIds.has(theme.id),
      ),
    ]);
    applyAppearance(currentAppearance());
    // An agent plugin changes the chat catalog too; menus and tabs read it reactively.
    void refreshClientAgents();
    // Browser runtime follows the same catalog: trust, disable and hash changes take effect.
    // A refresh keeps project packages active when settings are open inside a project.
    void refreshPluginRuntime();
    if (selectedId.value && !next.plugins.some((item) => item.id === selectedId.value))
      selectedId.value = "";
  }

  async function perform(action: () => Promise<PluginCatalog | void>, success?: string) {
    if (disposed || busy.value) throw new Error("Дождитесь завершения операции с плагинами");
    busy.value = true;
    error.value = "";
    status.value = "";
    try {
      const next = await action();
      if (next) accept(next);
      if (success) status.value = success;
      return next;
    } catch (reason) {
      if (!disposed)
        error.value = reason instanceof Error ? reason.message : "Не удалось выполнить действие";
      throw reason;
    } finally {
      if (!disposed) busy.value = false;
    }
  }

  function load() {
    void marketplace.search("").catch(() => {});
    return perform(fetchPlugins);
  }

  function open(id: string) {
    const plugin = catalog.value?.plugins.find((item) => item.id === id);
    if (!plugin) throw new Error("Плагин не найден");
    selectedId.value = id;
    pageTab.value = defaultPluginPageTab(plugin);
    return plugin;
  }

  function close() {
    selectedId.value = "";
  }

  function setPageTab(tab: string) {
    if (!isPluginPageTab(tab)) throw new Error("Неизвестная вкладка плагина");
    pageTab.value = tab;
    return tab;
  }

  function setFilter(next: { kind?: string; mode?: string }) {
    if (next.kind !== undefined) {
      if (!isPluginKindFilter(next.kind)) throw new Error("Неизвестный фильтр плагинов");
      kind.value = next.kind;
    }
    if (next.mode !== undefined) {
      if (!isThemeModeFilter(next.mode)) throw new Error("Неизвестный режим темы");
      mode.value = next.mode;
    }
    return { kind: kind.value, mode: mode.value };
  }

  function setEnabled(id: string, enabled: boolean) {
    const plugin = catalog.value?.plugins.find((item) => item.id === id);
    if (!plugin) throw new Error("Плагин не найден");
    return perform(
      () => pluginAction(enabled ? "enable" : "disable", { id }),
      enabled ? "Плагин включён" : "Плагин выключен",
    );
  }

  function trust(id: string) {
    const plugin = catalog.value?.plugins.find((item) => item.id === id);
    if (!plugin) throw new Error("Плагин не найден");
    return perform(() => pluginAction("trust", { id }), "Доверие к коду плагина подтверждено");
  }

  function remove(id: string) {
    const plugin = catalog.value?.plugins.find((item) => item.id === id);
    if (!plugin) throw new Error("Плагин не найден");
    return perform(() => pluginAction("remove", { id }), "Плагин удалён");
  }

  async function applyTheme(id: string) {
    const theme = catalog.value?.availableThemes.find((item) => item.id === id);
    if (!theme) throw new Error("Тема недоступна: включите её плагин и обновите каталог");
    const previous = currentAppearance();
    applyAppearance(theme.id);
    try {
      await perform(() => saveAppearance(theme.id), `Тема «${theme.title}» применена`);
    } catch (reason) {
      if (!disposed) applyAppearance(previous);
      throw reason;
    }
    return theme;
  }

  async function install(path: string) {
    if (!path.trim()) throw new Error("Укажите путь к папке плагина");
    const next = await perform(
      () => pluginAction("install", { path: path.trim() }),
      "Плагин установлен",
    );
    if (!disposed) installPath.value = "";
    return next;
  }

  async function installFromSource(source: string, build = false) {
    if (!source.trim()) throw new Error("Укажите npm-пакет или Git-репозиторий");
    const next = await perform(
      () => pluginAction("install-source", { source: source.trim(), build }),
      build ? "Плагин собран, доверен и включён" : "Плагин установлен из источника",
    );
    if (!disposed) installSource.value = "";
    if (!disposed) preview.current.value = undefined;
    return next;
  }

  async function chooseFolder() {
    const picked = await pickFolder();
    if (picked.cancelled || !picked.path) return;
    installPath.value = picked.path;
    return install(picked.path);
  }

  async function rebuild(id: string, path: string) {
    if (!id && !path) throw new Error("Укажите плагин или папку с исходниками");
    return perform(
      () =>
        pluginAction("rebuild", {
          ...(id ? { id } : {}),
          ...(path ? { path } : {}),
        }),
      "Плагин пересобран, доверен и включён",
    );
  }

  function themeArgument(value: unknown): string {
    const args = commandArgs(value);
    const id = optionalStringArg(args, "id");
    if (id) return id;
    const pluginId = optionalStringArg(args, "pluginId");
    const themeId = optionalStringArg(args, "themeId");
    if (!pluginId || !themeId) throw new Error("Укажите id или pluginId и themeId");
    return `${pluginId}/${themeId}`;
  }

  commands.scope.registerCommand({
    id: "ide.plugins.list",
    title: "Список локальных плагинов",
    description:
      "Возвращает локальные плагины, их статусы, диагностику, темы и декларативных агентов.",
    run: () => catalog.value?.plugins ?? [],
  });
  commands.scope.registerCommand({
    id: "ide.plugins.refresh",
    title: "Обновить каталог плагинов",
    description: "Заново читает локальные пакеты и обновляет темы и доступных агентов.",
    enabled: () => !busy.value,
    run: load,
  });
  commands.scope.registerCommand({
    id: "ide.plugin.open",
    title: "Открыть карточку плагина",
    description: "Выбирает локальный плагин и показывает README или вклады пакета.",
    arguments: { id: "string: имя пакета плагина" },
    run: (value) => open(optionalStringArg(commandArgs(value), "id") ?? ""),
  });
  commands.scope.registerCommand({
    id: "ide.plugin.close",
    title: "Закрыть страницу плагина",
    description: "Возвращает к каталогу установленных плагинов.",
    run: close,
  });
  commands.scope.registerCommand({
    id: "ide.plugin.page.tab",
    title: "Вкладка страницы плагина",
    description: "Переключает просмотр пакета между README и списком вкладов.",
    arguments: { tab: "string: readme | features" },
    run: (value) => setPageTab(optionalStringArg(commandArgs(value), "tab") ?? ""),
  });
  commands.scope.registerCommand({
    id: "ide.plugins.filter",
    title: "Фильтр каталога плагинов",
    description: "Отбирает пакеты по виду вклада и режиму темы.",
    arguments: {
      kind: "string: all | themes | agents | ui | code | issues",
      mode: "string: all | dark | light — режим темы",
    },
    run: (value) => {
      const args = commandArgs(value);
      return setFilter({
        kind: optionalStringArg(args, "kind"),
        mode: optionalStringArg(args, "mode"),
      });
    },
  });
  for (const enabled of [true, false]) {
    commands.scope.registerCommand({
      id: enabled ? "ide.plugin.enable" : "ide.plugin.disable",
      title: enabled ? "Включить плагин" : "Выключить плагин",
      description: enabled
        ? "Включает плагин и публикует его темы в настройках интерфейса."
        : "Выключает плагин и убирает его темы; активная внешняя тема временно заменяется тёмной.",
      arguments: { id: "string: имя пакета плагина" },
      enabled: () => !busy.value,
      run: (value) => setEnabled(optionalStringArg(commandArgs(value), "id") ?? "", enabled),
    });
  }
  commands.scope.registerCommand({
    id: "ide.plugin.trust",
    title: "Подтвердить доверие к коду плагина",
    description:
      "Запоминает хеш текущего содержимого пакета. Без этого браузерный или серверный код и агенты плагина не запускаются; после изменения пакета доверие нужно подтвердить снова.",
    arguments: { id: "string: имя пакета плагина" },
    enabled: () => !busy.value,
    run: (value) => trust(optionalStringArg(commandArgs(value), "id") ?? ""),
  });
  commands.scope.registerCommand({
    id: "ide.plugin.remove",
    title: "Удалить плагин",
    description:
      "Удаляет управляемую установку плагина и его состояние. Плагин, установленный вручную, нужно удалить из его папки.",
    arguments: { id: "string: имя пакета плагина" },
    enabled: () => !busy.value,
    run: (value) => remove(optionalStringArg(commandArgs(value), "id") ?? ""),
  });
  commands.scope.registerCommand({
    id: "ide.plugin.theme.apply",
    title: "Применить тему плагина",
    description:
      "Применяет и сохраняет включённую внешнюю тему по полному id либо по pluginId и themeId; при ошибке возвращает прежнюю схему.",
    arguments: {
      id: "string: полный ID <package>/<theme>; альтернатива pluginId+themeId",
      pluginId: "string: имя пакета, используется вместе с themeId",
      themeId: "string: локальный ID темы, используется вместе с pluginId",
    },
    enabled: () => !busy.value,
    run: (value) => applyTheme(themeArgument(value)),
  });
  commands.scope.registerCommand({
    id: "ide.plugins.install",
    title: "Установить плагин из локальной папки",
    description:
      "Копирует проверенный пакет из указанной папки. Темы включаются сразу, агент ждёт подтверждения доверия.",
    arguments: { path: "string: абсолютный путь к папке с package.json; без него — поле экрана" },
    enabled: () => !busy.value,
    run: (value) => install(optionalStringArg(commandArgs(value), "path") ?? installPath.value),
  });
  registerPluginSourceCommands({
    scope: commands.scope,
    marketplace,
    installSource,
    busy,
    install: installFromSource,
  });
  commands.scope.registerCommand({
    id: "ide.plugins.rebuild",
    title: "Собрать и подключить плагин из папки",
    description:
      "Запускает projector.build в папке, устанавливает результат, подтверждает доверие и включает плагин. Выполняет код сборки из этой папки.",
    arguments: { path: "string: абсолютный путь к папке с package.json; без него — поле экрана" },
    enabled: () => !busy.value,
    run: (value) =>
      rebuild("", optionalStringArg(commandArgs(value), "path") ?? installPath.value.trim()),
  });
  commands.scope.registerCommand({
    id: "ide.plugin.rebuild",
    title: "Пересобрать плагин из сохранённой папки",
    description:
      "Запускает projector.build в папке, из которой плагин установлен, затем включает результат с доверием.",
    arguments: { id: "string: имя пакета плагина; без него — открытая карточка" },
    enabled: () => !busy.value,
    run: (value) => rebuild(optionalStringArg(commandArgs(value), "id") ?? selectedId.value, ""),
  });
  commands.scope.registerCommand({
    id: "ide.plugins.folder.open",
    title: "Выбрать и установить папку плагина",
    description: "Открывает системный выбор папки и устанавливает выбранный плагин.",
    enabled: () => !busy.value,
    run: chooseFolder,
  });
  registerPluginSettingsCommands(commands.scope, selectedId);

  onMounted(() => void load().catch(() => {}));
  onBeforeUnmount(() => {
    disposed = true;
    marketplace.dispose();
  });
  return {
    catalog,
    selected,
    selectedId,
    filtered,
    summary,
    runtimeDiagnostics,
    query,
    kind,
    mode,
    pageTab,
    installPath,
    installSource,
    sourcePreview: preview.current,
    sourcePreviewBusy: preview.loading,
    marketplaceQuery: marketplace.query,
    marketplaceResults: marketplace.results,
    marketplaceBusy: marketplace.busy,
    marketplaceError: marketplace.error,
    busy,
    error,
    status,
    commands,
  };
}
