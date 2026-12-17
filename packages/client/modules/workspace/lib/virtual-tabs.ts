import { canvasTab, catalogTab } from "../../canvas/index.ts";
import { defineTab, singletonTab } from "../../workspace-api/index.ts";
import { mediaTab } from "../../media/index.ts";
import { workflowTabTypes } from "../../workflows/index.ts";

const hostOf = (url?: string) => {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
};

/** Kinds every workspace has; profiles add their own through `profile.tabs`. */
export const baseTabTypes = [
  singletonTab("start", "start:setup", "Старт", "Первичная настройка Projector", {
    subtitle: "быстрый старт",
    command: {
      id: "ide.workbench.start.open",
      title: "Открыть стартовую вкладку",
      description:
        "Открывает стартовую вкладку первичной настройки Projector: выбор имеющихся подписок на внешние агенты, установка официальных плагинов-агентов и настройка провайдера API для встроенного агента.",
    },
  }),
  singletonTab("settings", "settings:app", "Настройки", "Настройки Projector", {
    subtitle: "настройки Projector",
    command: {
      id: "ide.workbench.settings.open",
      title: "Открыть настройки Projector",
      description:
        "Открывает общие настройки Projector во вкладке текущего воркспейса. Повторный вызов фокусирует существующую вкладку; формы сохраняют черновики до её закрытия.",
    },
  }),
  singletonTab("analytics", "analytics:usage", "Аналитика расхода", "Расход агентов и лимиты", {
    subtitle: "расход и лимиты",
    command: {
      id: "ide.workbench.analytics.open",
      title: "Открыть аналитику расхода",
      description:
        "Открывает вкладку с расходом токенов и стоимостью ответов агентов, долями моделей и проектов, балансом провайдеров и лимитами подписок. Повторный вызов фокусирует существующую вкладку.",
    },
  }),
  singletonTab(
    "keybindings",
    "settings:keybindings",
    "Горячие клавиши",
    "Настройки горячих клавиш",
    {
      subtitle: "настройки IDE",
      command: { id: "ide.workbench.keybindings.open", title: "Открыть горячие клавиши" },
    },
  ),
  singletonTab("network", "network:info", "Локальная сеть", "Доступ по локальной сети", {
    subtitle: "доступ по сети",
    command: {
      id: "ide.workbench.server.network.open",
      title: "Показать доступ по локальной сети",
    },
  }),
  defineTab<{ path: string; directory?: boolean }>({
    id: "entry-info",
    key: ({ path }) => `entry-info:${path ?? ""}`,
    path: ({ path }) => (path ? path.split("/").filter(Boolean).at(-1)! : "Корень проекта"),
    title: ({ path }) => path || "Корень проекта",
    subtitle: "информация о записи",
    hint: ({ path }) => path || "корень проекта",
    read: ({ path }, content) => ({
      text: content,
      note: `Информация о ${path ? `«${path}»` : "корне проекта"}`,
    }),
    create: () => ({ path: "" }),
    command: {
      id: "ide.workbench.entryInfo.open",
      title: "Открыть информацию о записи",
      description:
        "Открывает вкладку с размером, числом файлов и папок, символическими ссылками и датой последнего изменения файла или папки. Для папки размер считается рекурсивно, без перехода по символическим ссылкам; при превышении лимита времени или числа записей часть содержимого может быть не учтена.",
      requires: "entryInfo",
      optional: {
        path: "Путь файла или папки внутри проекта; без аргумента — корень проекта",
      },
    },
  }),
  defineTab<{ id: string; url?: string; title?: string }>({
    id: "browser",
    key: ({ id }) => `browser:${id}`,
    path: ({ title, url }) => title || hostOf(url) || "Браузер",
    title: ({ url }) => url || "Браузер",
    subtitle: "псевдобраузер",
    create: () => ({ id: Math.random().toString(36).slice(2, 10) }),
    read: ({ url, title }) => ({
      text: `${title ? `${title}\n` : ""}${url ?? ""}`,
      note: "Браузер",
    }),
    command: {
      id: "ide.workbench.browser.open",
      title: "Открыть браузер",
      description:
        "Открывает новую вкладку-псевдобраузер: адресная строка, история, страницы из интернета (через прокси Projector) и dev-серверы проекта. Для перехода по адресу используйте ide.workbench.browser.navigate.",
    },
  }),
  mediaTab,
  ...workflowTabTypes,
  canvasTab,
  catalogTab,
  defineTab<{ id: string; title?: string }>({
    id: "trajectory",
    key: ({ id }) => `trajectory:${id}`,
    path: ({ title }) => title || "Траектория",
    title: ({ title }) => title || "Траектория",
    subtitle: "ходы и вызовы",
    hint: () => "Данные передаёт агент или файл .trajectory.json",
    preview: false,
  }),
  defineTab<{ groupId: string; title?: string }>({
    id: "bot-group",
    key: ({ groupId }) => `bot-group:${groupId}`,
    path: ({ title }) => title || "Общий чат",
    title: ({ title }) => title || "Общий чат ботов",
    subtitle: "общий чат ботов",
    hint: () => "Комната с несколькими ботами",
    preview: false,
    command: {
      id: "ide.workbench.botGroup.open",
      title: "Открыть вкладку общего чата ботов",
      description: "Открывает или фокусирует вкладку общего чата ботов по groupId.",
      arguments: { groupId: "ID общего чата ботов" },
      optional: { title: "Заголовок вкладки" },
    },
  }),
  singletonTab("review", "review:changes", "Ревью", "Ревью изменений", {
    subtitle: "замечания к diff",
    read: (_params, content) => ({
      text: content,
      note: "Ревью изменений",
    }),
  }),
  defineTab<{ hash: string; subject?: string }>({
    id: "commit",
    key: ({ hash }) => `commit:${hash}`,
    path: ({ hash }) => `Коммит ${hash.slice(0, 7)}`,
    title: ({ hash }, content) => `${content ? `${content} · ` : ""}${hash}`,
    hint: ({ subject }) => subject ?? "",
    read: ({ hash }, content) => ({ text: content, note: `Обзор коммита ${hash}` }),
  }),
];
