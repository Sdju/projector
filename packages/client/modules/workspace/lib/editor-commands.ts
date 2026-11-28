import type { Ref } from "vue";
import { shortcutKey } from "@ai-projector/core/modules/ide/index.ts";
import type { ContextMenuItem } from "../../../common/ui/context-menu.ts";
import { commandArgs, type useCommandScope } from "../../../common/utilities/commands.ts";
import { copyWithNotice } from "../../../common/utilities/notice.ts";
import type { TabRegistry, WorkspaceCapability } from "../../workspace-api/index.ts";
import type { FileScope } from "@ai-projector/core/modules/workspace/index.ts";
import { openWorkspaceInEditor, workspaceSiteUrl } from "../../workspace-api/index.ts";
import { normalizeBrowserInput } from "@ai-projector/core/modules/browser/index.ts";
import { isCsv, isEditable, isHtml, isMarkdown, type OpenFile } from "../open-file.ts";
import { registerSelectionCommands } from "./selection-commands.ts";
import { createEditorSelection, provideEditorSelection } from "./editor-selection.ts";
import { registerTrajectoryCommands } from "../../agent-trajectory/index.ts";
import { useTrajectoryPanelOpener } from "./workspace-aside.ts";

export interface EditorCommandContext {
  projectId: string;
  editorCommands: ReturnType<typeof useCommandScope>;
  register: (
    id: string,
    title: string,
    run: (args?: unknown) => unknown,
    enabled: (args?: unknown) => boolean,
    requires?: WorkspaceCapability,
    meta?: { description?: string; arguments?: Record<string, string> },
  ) => unknown;
  tabs: Ref<OpenFile[]>;
  active: () => OpenFile | undefined;
  activeKey: () => string;
  fileOf: (id: string) => OpenFile | undefined;
  saveFile: (file?: OpenFile) => Promise<boolean>;
  /** Отбрасывает правки вкладки и берёт версию с диска. */
  reloadFromDisk: (file: OpenFile) => Promise<void>;
  /** Оставляет правки вкладки при расхождении с диском. */
  keepMine: (file: OpenFile) => void;
  openFile: (path: string) => unknown;
  /** Opens a file and puts the cursor on `line` or selects the whole `line`..`endLine`. */
  openFileAt: (
    path: string,
    line?: number,
    endLine?: number,
    column?: number,
    options?: { external?: boolean },
  ) => unknown;
  openTab: (id: string, params?: Record<string, unknown>, options?: { preview?: boolean }) => void;
  selectTab: (key: string) => void;
  onOpenTab?: () => void;
  toggleFileSource: (file?: OpenFile) => void;
  /** Показывает файл в дереве: открывает сайдбар и раздел этого снимка. */
  revealInTree: (path: string, scope?: FileScope) => void | Promise<void>;
  tabTypes: TabRegistry;
}

/** Команды редактора: сохранение, показ в дереве, копирование пути, служебные вкладки и клавиши. */
export function registerEditorCommands(ctx: EditorCommandContext) {
  const { editorCommands, register, tabs, active, activeKey, fileOf, saveFile, openTab } = ctx;
  const selection = provideEditorSelection(
    createEditorSelection(() => editorCommands.run("ide.editor.selection.toChat")),
  );
  const trajectoryPanel = useTrajectoryPanelOpener();
  registerTrajectoryCommands({
    register,
    projectId: ctx.projectId,
    openTab,
    showPanel: trajectoryPanel
      ? (id) => trajectoryPanel.show(id)
      : () => {
          throw new Error("Правая панель недоступна в этом workspace");
        },
    mobile: trajectoryPanel ? () => trajectoryPanel.mobile() : () => false,
  });
  function commandFile(value?: unknown) {
    const args = commandArgs(value);
    if (args.id !== undefined && typeof args.id !== "string")
      throw new Error("id должен быть строкой");
    return tabs.value.find((tab) => !tab.virtual && tab.key === (args.id ?? activeKey()));
  }
  function lineArg(value: unknown, key: string) {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1)
      throw new Error(`${key}: нужно целое число от 1`);
    return value;
  }
  register(
    "ide.editor.path.open",
    "Открыть файл или папку проекта по пути",
    (value) => {
      const args = commandArgs(value);
      if (typeof args.path !== "string" || !args.path) throw new Error("Укажите путь");
      if (args.external !== undefined && typeof args.external !== "boolean")
        throw new Error("external должен быть boolean");
      const line = lineArg(args.line, "line");
      const endLine = lineArg(args.endLine, "endLine");
      if (endLine && !line) throw new Error("endLine требует line");
      if (args.directory === true) {
        if (args.external === true)
          throw new Error("Внешнюю папку нельзя показать в дереве проекта");
        return ctx.revealInTree(args.path);
      } else
        return ctx.openFileAt(args.path, line, endLine, lineArg(args.column, "column"), {
          external: args.external === true,
        });
    },
    () => true,
    undefined,
    {
      description:
        "Открывает файл проекта во вкладке редактора (или показывает папку в дереве) по пути, относительному корню проекта. Так открываются ссылки на файлы из чата; line и endLine показывают строку или выделяют диапазон. С external: true открывается файл на диске вне проекта.",
      arguments: {
        path: "Путь относительно корня проекта или абсолютный путь при external",
        external: "true, если путь — файл на диске вне проекта",
        directory: "true, если путь — папка: она будет показана в дереве",
        line: "Строка, на которую поставить курсор (с 1)",
        endLine: "Последняя строка диапазона: файл откроется с выделением line..endLine",
        column: "Столбец курсора (с 1); действует без endLine",
      },
    },
  );
  registerSelectionCommands({
    projectId: ctx.projectId,
    run: (id, commandArgument) => ctx.editorCommands.scope.executeCommand(id, commandArgument),
    current: () => selection.current.value,
    register,
  });
  register(
    "ide.editor.file.save",
    "Сохранить",
    async (args) => {
      const file = commandFile(args)!;
      if (!(await saveFile(file))) throw new Error(file.saveError || "Не удалось сохранить файл");
    },
    (args) => !!commandFile(args) && isEditable(commandFile(args)!),
    "write",
  );
  register(
    "ide.editor.file.reloadFromDisk",
    "Загрузить файл с диска",
    async (args) => {
      await ctx.reloadFromDisk(commandFile(args)!);
    },
    (args) => !!commandFile(args) && !commandFile(args)!.readonly,
    undefined,
    {
      description:
        "Перечитывает файл с диска и отбрасывает несохранённые правки во вкладке. Разрешает конфликт, когда файл изменили снаружи (например, агент), пока он был открыт с правками.",
      arguments: { id: "Ключ вкладки; по умолчанию активная вкладка" },
    },
  );
  register(
    "ide.editor.file.keepMine",
    "Оставить мою версию файла",
    (args) => {
      ctx.keepMine(commandFile(args)!);
    },
    (args) => commandFile(args)?.conflict?.disk !== undefined,
    "write",
    {
      description:
        "При конфликте с изменением на диске оставляет правки во вкладке: следующее сохранение перезапишет версию на диске. Доступна только пока конфликт есть.",
      arguments: { id: "Ключ вкладки; по умолчанию активная вкладка" },
    },
  );
  register(
    "ide.editor.file.reveal",
    "Показать в дереве файлов",
    (args) => ctx.revealInTree(commandFile(args)!.path, commandFile(args)!.scope),
    (args) => !!commandFile(args) && !commandFile(args)!.external,
  );
  register(
    "ide.editor.file.openInEditor",
    "Открыть во внешнем редакторе",
    (value) => {
      const file = commandFile(value);
      const args = commandArgs(value);
      const line =
        typeof args.line === "number" && Number.isInteger(args.line) && args.line >= 1
          ? args.line
          : undefined;
      return openWorkspaceInEditor(ctx.projectId, file!.path, line);
    },
    (args) => !!commandFile(args) && !commandFile(args)!.external && !commandFile(args)!.scope,
    "reveal",
    {
      description:
        "Открывает текущий локальный файл во внешнем редакторе ($VISUAL, $EDITOR, code или cursor) на машине сервера.",
      arguments: {
        id: "Ключ вкладки; по умолчанию активная вкладка",
        line: "Номер строки с 1 (необязательно)",
      },
    },
  );
  register(
    "ide.workbench.tree.reveal",
    "Показать в проекте",
    (value) => {
      const { path } = commandArgs(value);
      if (typeof path !== "string" || !path.trim()) throw new Error("Укажите path");
      return ctx.revealInTree(path);
    },
    () => true,
    undefined,
    {
      description:
        "Открывает боковую панель «Файлы» и показывает в дереве проекта файл или папку по пути относительно корня проекта, раскрывая родительские каталоги.",
      arguments: { path: "Путь относительно корня проекта" },
    },
  );
  register(
    "ide.editor.file.copyRelativePath",
    "Копировать относительный путь",
    async (args) => {
      await copyWithNotice(null, commandFile(args)!.path, "Путь скопирован");
    },
    (args) => !!commandFile(args),
  );
  for (const [kind, label, match, view] of [
    ["markdown", "Markdown", isMarkdown, "документа"],
    ["csv", "CSV", isCsv, "таблицы"],
  ] as const)
    register(
      `ide.editor.${kind}.toggleSource`,
      `Переключить исходник ${label}`,
      (args) => ctx.toggleFileSource(commandFile(args)),
      (args) => !!commandFile(args) && match(commandFile(args)!),
      undefined,
      {
        description: `Переключает ${label}-файл между режимом ${view} и исходником.`,
        arguments: { id: "Ключ вкладки; по умолчанию активная вкладка" },
      },
    );
  const htmlFile = (args?: unknown) => {
    const file = commandFile(args);
    return file && isHtml(file) && workspaceSiteUrl(ctx.projectId, file.path) ? file : undefined;
  };
  register(
    "ide.editor.html.reload",
    "Перезагрузить HTML-страницу",
    (args) => {
      const file = htmlFile(args)!;
      file.htmlReload = (file.htmlReload ?? 0) + 1;
    },
    (args) => !!htmlFile(args),
    undefined,
    {
      description:
        "Заново загружает страницу открытого HTML-файла вместе со стилями, скриптами и картинками. Страница читает файлы с диска, поэтому несохранённые правки не видны.",
      arguments: { id: "Ключ вкладки; по умолчанию активная вкладка" },
    },
  );
  register(
    "ide.editor.html.openInBrowser",
    "Открыть HTML-страницу в браузере",
    (args) => {
      const file = htmlFile(args)!;
      window.open(workspaceSiteUrl(ctx.projectId, file.path), "_blank", "noopener");
    },
    (args) => !!htmlFile(args),
    undefined,
    {
      description:
        "Открывает HTML-файл как страницу в новой вкладке браузера: относительные пути разрешаются от его каталога в проекте.",
      arguments: { id: "Ключ вкладки; по умолчанию активная вкладка" },
    },
  );
  const browserTab = (args?: unknown) => {
    const id = commandArgs(args).id;
    return tabs.value.find((tab) => tab.virtual === "browser" && tab.key === (id ?? activeKey()));
  };
  const browserUrl = (args?: unknown) => {
    const url = commandArgs(args).url;
    if (typeof url !== "string" || !url.trim()) throw new Error("Укажите адрес страницы");
    return normalizeBrowserInput(url);
  };
  register(
    "ide.workbench.browser.navigate",
    "Открыть адрес в браузере",
    (args) => {
      const url = browserUrl(args);
      const tab = browserTab(args);
      if (tab) {
        tab.params = { ...tab.params, url };
        ctx.selectTab(tab.key);
      } else
        openTab("browser", { ...ctx.tabTypes.get("browser")!.create!(), url }, { preview: false });
      ctx.onOpenTab?.();
    },
    () => ctx.tabTypes.has("browser"),
    undefined,
    {
      description:
        "Открывает адрес во вкладке-псевдобраузере: в активной, если она браузерная (или в вкладке с указанным id), иначе в новой. Принимает полный URL, localhost:порт, домен или поисковый запрос. Страницы из интернета загружаются через прокси Projector, localhost и локальная сеть — напрямую.",
      arguments: {
        url: "URL, localhost:порт, домен или поисковый запрос",
        id: "Ключ браузерной вкладки; по умолчанию активная браузерная, иначе новая",
      },
    },
  );
  register(
    "ide.editor.html.openInBrowserTab",
    "Открыть HTML-страницу во вкладке браузера",
    (args) => {
      const file = htmlFile(args)!;
      const url = new URL(workspaceSiteUrl(ctx.projectId, file.path), location.origin).href;
      openTab(
        "browser",
        { ...ctx.tabTypes.get("browser")!.create!(), url, title: file.path },
        { preview: false },
      );
      ctx.onOpenTab?.();
    },
    (args) => !!htmlFile(args) && ctx.tabTypes.has("browser"),
    undefined,
    {
      description:
        "Открывает HTML-файл проекта как страницу во вкладке-псевдобраузере (с адресной строкой и историей) вместо просмотра рядом с кодом.",
      arguments: { id: "Ключ вкладки; по умолчанию активная вкладка" },
    },
  );
  register(
    "ide.editor.file.open",
    "Открыть файл",
    (args) => ctx.openFile(commandFile(args)!.path),
    (args) => !!commandFile(args) && commandFile(args)!.original !== undefined,
  );
  function tabActions(id: string): ContextMenuItem[] {
    const file = fileOf(id);
    const common = [
      editorCommands.item("ide.workbench.panel.splitRight", { id }, { separator: true }),
      editorCommands.item("ide.workbench.panel.splitDown", { id }),
      editorCommands.item("ide.workbench.panel.hideGroup", { id }),
    ];
    if (!file || file.virtual) return common;
    return [
      ...(file.original !== undefined ? [editorCommands.item("ide.editor.file.open", { id })] : []),
      ...(isHtml(file)
        ? [
            editorCommands.item("ide.editor.html.openInBrowserTab", { id }, { separator: true }),
            editorCommands.item("ide.editor.html.openInBrowser", { id }),
          ]
        : []),
      editorCommands.item("ide.editor.file.save", { id }, { separator: true }),
      editorCommands.item("ide.editor.file.reveal", { id }),
      editorCommands.item("ide.editor.file.copyRelativePath", { id }),
      ...common,
    ];
  }
  // A kind that wants a command declares it; the workspace does not know the kinds.
  for (const { id, command, create } of ctx.tabTypes.list())
    if (command)
      register(
        command.id,
        command.title,
        (args) => {
          let params: Record<string, unknown> | undefined;
          if (command.arguments) {
            // Only the declared arguments become tab parameters, and all of them are required.
            const given = commandArgs(args);
            params = {};
            for (const key of Object.keys(command.arguments)) {
              const value = given[key];
              if (typeof value !== "string" || !value) return;
              params[key] = value;
            }
          } else {
            params = create?.();
            // A given optional parameter replaces the new instance's own: it names an existing one.
            const given = commandArgs(args);
            for (const key of Object.keys(command.optional ?? {})) {
              const value = given[key];
              if (typeof value === "string" && value) params = { ...params, [key]: value };
            }
          }
          openTab(id, params);
          ctx.onOpenTab?.();
        },
        () => true,
        command.requires as WorkspaceCapability | undefined,
        { description: command.description, arguments: command.arguments ?? command.optional },
      );
  function editorKeydown(event: KeyboardEvent) {
    const save = ctx.tabTypes.behaviorOf(active()?.virtual)?.save;
    if (save && (event.ctrlKey || event.metaKey) && shortcutKey(event) === "s") {
      event.preventDefault();
      event.stopPropagation();
      void save();
      return;
    }
    if (!(event.target as Element).closest("[data-own-keys], .terminal-view"))
      editorCommands.keydown(event);
  }
  function editorFocus(event: FocusEvent) {
    if (
      !(event.target as Element)?.closest(
        ".workspace-tabs, .keybindings-editor, .terminal-view, .network-panel",
      )
    )
      editorCommands.scope.activate();
  }
  return { tabActions, editorKeydown, editorFocus };
}
