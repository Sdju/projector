import { HubSettings } from "../hub/index.ts";
import { FavoriteFolders, InterfaceSettings } from "../launcher/index.ts";
import { EditorSettings, FilesExcludeSettings } from "../workspace/index.ts";
import { KeybindingsEditor } from "../ide/index.ts";
import { NetworkSettings, OpenAiGatewaySettings } from "../network/index.ts";
import { GithubSettings } from "../github/index.ts";
import { GitlabSettings } from "../gitlab/index.ts";
import { DockerSettings } from "../docker/index.ts";
import { ProviderPanel } from "../provider/index.ts";
import { AboutSettings } from "../app-update/index.ts";
import { PwaSettings } from "../pwa/index.ts";
import { PluginSettings } from "../plugins/index.ts";
import {
  AgentHooksSettings,
  AgentMcpSettings,
  AgentSkillsSettings,
  AgentSettings,
  AgentWebSettings,
  AgentMemorySettings,
  AgentJudgeSettings,
} from "../agent/index.ts";
import { AgentRoleSettings } from "../agent-roles/index.ts";
import { AgentBotSettings } from "../agent-bots/index.ts";
import { AgentRouterSettings } from "../agent-routers/index.ts";
import { AgentPresetsSettings } from "../agent-presets/index.ts";
import { type SettingsSection } from "../settings/index.ts";

export const settingsSections: SettingsSection[] = [
  {
    id: "about",
    title: "О приложении",
    group: "Среда",
    icon: "info",
    description: "Версия, канал установки и предложение обновиться из npm.",
    keywords: "версия about обновление npm latest ide native hub install restart projector",
    component: AboutSettings,
  },
  {
    id: "interface",
    title: "Интерфейс",
    group: "Среда",
    icon: "palette",
    description: "Режим запуска, системная горячая клавиша, цветовая схема и размер текста.",
    keywords:
      "окно браузер GTK трей хоткей shortcut запуск цвет тема схема светлая тёмная appearance шрифт размер текст чат терминал font",
    component: InterfaceSettings,
    items: [
      {
        id: "pwa",
        title: "Приложение",
        icon: "app-window",
        description: "Установка на домашний экран, отдельное окно и полноэкранный режим.",
        keywords:
          "pwa установка приложение иконка домашний экран ярлык fullscreen полный экран standalone service worker кеш офлайн",
        component: PwaSettings,
      },
      {
        id: "editor",
        title: "Редактор",
        icon: "code",
        description: "Тема и размер шрифта кода во всех проектах.",
        keywords: "цвет тема подсветка код diff шрифт размер font size appearance",
        component: EditorSettings,
        props: { embedded: true },
      },
    ],
  },
  {
    id: "plugins",
    title: "Плагины",
    group: "Среда",
    icon: "puzzle",
    description: "Локальные пакеты с темами, агентами, панелями и доверенным кодом.",
    keywords:
      "плагины расширения темы цвета схемы агент ACP доверие локальная папка plugins agents themes",
    component: PluginSettings,
  },
  {
    id: "folders",
    title: "Проекты",
    group: "Среда",
    icon: "folder-open",
    description:
      "Папки с проектами: их проекты идут первыми, на диске ищутся ещё не открытые, внутри создаются новые.",
    keywords:
      "избранное папки проекты создать новый проект каталог на диске favorite folder избранные",
    component: FavoriteFolders,
    items: [
      {
        id: "files",
        title: "Исключения файлов",
        icon: "eye-off",
        description: "Исключения дерева проекта и поиска через glob-паттерны files.exclude.",
        keywords:
          "exclude files.exclude glob скрыть дерево node_modules dist .git vendor coverage поиск файлы",
        component: FilesExcludeSettings,
        props: { embedded: true },
      },
    ],
  },
  {
    id: "keybindings",
    title: "Горячие клавиши",
    group: "Среда",
    icon: "keyboard",
    description: "Сочетания клавиш для команд Projector.",
    keywords: "keyboard shortcut хоткей команды сочетания",
    component: KeybindingsEditor,
    props: { embedded: true },
  },
  {
    id: "network",
    title: "Сеть",
    group: "Подключения",
    icon: "globe",
    description: "Доступ с других устройств и пароль локальной сети.",
    keywords: "LAN localhost телефон пароль доступ сервер",
    component: NetworkSettings,
  },
  {
    id: "hub",
    title: "Hub",
    group: "Подключения",
    icon: "network",
    description: "Подключение этой машины к общему веб-интерфейсу Projector.",
    keywords: "hub устройства удалённый доступ туннель токен сервер QR телефон вход",
    component: HubSettings,
  },
  {
    id: "openai-api",
    title: "OpenAI API",
    group: "Подключения",
    icon: "simple-icons:openai",
    description: "OpenAI-совместимый API Projector для других приложений на машине.",
    keywords: "OpenAI API шлюз gateway proxy v1 chat completions провайдер ключ AI LLM",
    component: OpenAiGatewaySettings,
  },
  {
    id: "git",
    title: "Git",
    group: "Подключения",
    icon: "git-branch",
    description: "Авторизация GitHub и GitLab и папки для импорта репозиториев.",
    keywords: "git интеграции импорт репозиторий",
    items: [
      {
        id: "github",
        title: "GitHub",
        icon: "simple-icons:github",
        description: "Авторизация и папка для импорта репозиториев.",
        keywords: "интеграции OAuth Client ID token токен PAT импорт папка репозиторий",
        component: GithubSettings,
      },
      {
        id: "gitlab",
        title: "GitLab",
        icon: "simple-icons:gitlab",
        description: "Токен, адрес сервера и папка для импорта проектов GitLab.",
        keywords: "интеграции gitlab self-hosted token токен PAT импорт папка проект клонирование",
        component: GitlabSettings,
      },
    ],
  },
  {
    id: "docker",
    title: "Docker",
    group: "Подключения",
    icon: "container",
    description: "Локальное окружение Docker и состояние подключения.",
    keywords: "интеграции контейнер context daemon compose окружение",
    component: DockerSettings,
  },
  {
    id: "providers",
    title: "Модели и провайдеры",
    group: "Агент",
    icon: "cpu",
    description: "Провайдеры OpenAI-compatible API для агента Projector.",
    keywords: "Qwen OpenAI API key ключ URL модель AI LLM",
    component: ProviderPanel,
  },
  {
    id: "agents",
    title: "Агенты",
    group: "Агент",
    icon: "bot",
    description:
      "Включение, режим сессий и возможности каждого адаптера — на одной странице у агента.",
    keywords:
      "интеграции адаптеры кодовые агенты включить отключить выключить сессия терминал GUI TUI графический чат режим вывод возможности умения фичи виджеты widgets графики формы команды IDE MCP",
    component: AgentSettings,
  },
  {
    id: "agent-roles",
    title: "Роли агентов",
    group: "Агент",
    icon: "sparkles",
    description:
      "Служебные роли, Listener и пресеты чатов: агент, модель, контекст распознавания и настройки.",
    keywords:
      "роли agent roles doctor lens judge listener доктор линза судья модель служебные внутренние вызовы chat роль чата пресет preset распознавание речь диктовка медиа speech transcribe контекст словарь",
    component: AgentRoleSettings,
  },
  {
    id: "agent-bots",
    title: "Боты",
    group: "Агент",
    icon: "bot",
    description: "Постоянные сотрудники на chat-ролях, с Home Chat и собственной памятью.",
    keywords: "боты постоянный сотрудник coworker home chat память боты ассистент",
    component: AgentBotSettings,
  },
  {
    id: "agent-routers",
    title: "Роутеры",
    group: "Агент",
    icon: "waypoints",
    description:
      "Каскады агентов и моделей для ролей и workflow. Выбор по приоритету и графику расхода подписок.",
    keywords: "роутер router smart model автовыбор маршрутизация каскад quota pace график расхода",
    component: AgentRouterSettings,
  },
  {
    id: "agent-presets",
    title: "Пресеты агента",
    group: "Агент",
    icon: "zap",
    description:
      "Готовые первые запросы для любого агента: обычный текст или форма, которую агент написал.",
    keywords:
      "пресеты preset старт стартовые чипы chips запросы prompt форма form подсказки suggestions",
    component: AgentPresetsSettings,
  },
  {
    id: "agent-projector",
    title: "Агент Projector",
    group: "Агент",
    icon: "brain",
    description: "Память, инструменты и поведение встроенного агента.",
    keywords: "штатный встроенный агент Projector",
    items: [
      {
        id: "agent-judge",
        title: "Судья",
        icon: "scale",
        description: "Оценка риска действий и автоматическое разрешение безопасных запросов.",
        keywords: "судья judge риск безопасность подтверждение разрешение авто threshold",
        component: AgentJudgeSettings,
      },
      {
        id: "agent-memory",
        title: "Память",
        icon: "database",
        description: "Заметки, которые штатный агент помнит между разговорами.",
        keywords: "память заметки запомни memory агент Projector инструкции предпочтения",
        component: AgentMemorySettings,
      },
      {
        id: "agent-mcp",
        title: "MCP-серверы",
        icon: "server",
        description: "Внешние серверы с инструментами для штатного агента.",
        keywords: "mcp сервер инструменты model context protocol агент Projector stdio http sse",
        component: AgentMcpSettings,
      },
      {
        id: "agent-hooks",
        title: "Хуки",
        icon: "workflow",
        description: "Команды до и после инструментов агента и после его ответа.",
        keywords: "хуки hooks уведомление PreToolUse PostToolUse Stop команда агент Projector",
        component: AgentHooksSettings,
      },
      {
        id: "agent-web",
        title: "Веб-поиск",
        icon: "search",
        description: "Поисковый сервис, через который штатный агент ищет в интернете.",
        keywords: "веб поиск интернет search brave searxng агент Projector ключ",
        component: AgentWebSettings,
      },
      {
        id: "agent-skills",
        title: "Навыки и команды",
        icon: "wrench",
        description: "Навыки и слэш-команды, которые находит штатный агент.",
        keywords: "навыки skills слэш команды slash prompt SKILL.md агент Projector",
        component: AgentSkillsSettings,
      },
    ],
  },
];
