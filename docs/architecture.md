# Архитектура Projector

Projector организован по FEOD во всех шести пакетах pnpm workspace (`packages/`): `@ai-projector/client`, `@ai-projector/server`, `@ai-projector/native`, `@ai-projector/core`, `@ai-projector/cli`, `@ai-projector/hub` (плюс `@ai-projector/plugin-api` для авторов плагинов). Между пакетами импорты идут строго по имени пакета (`workspace:*`), внутри — относительными путями. Оболочка приложения (`index.html`, `public`, `resources`, `dist`, `bin`, общие тесты и конфиги) находится в корне репозитория.

## Корни и слои FEOD

| Корень            | Слои и границы                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/client` | `app` (Vue bootstrap, router, layouts, assets) → `pages` (URL) → `modules` (бизнес-логика; общий UI-кит и UI-runtime — лист `modules/ui` с публичными подмодулями, не импортирует другие клиентские модули) → `common` (тонкие однофайловые утилиты без бизнес-зависимостей и общих `index.ts`; `~icons` допустим только в `modules/ui/icons/sets.ts`, см. [icons.md](icons.md)) + `globals`. Использует только browser-compatible модули `core`.                                                                                                                                                                          |
| `packages/server` | `app` (Vite plugin, HTTP-композиция `app/api.ts`) → `routes` (обработчики по URL) / `middlewares` (доступ) → `modules` (серверная логика).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `packages/hub`    | `app` + `modules` (авторизация, туннели, раздача UI). Зависит только от `core` (включая `core/modules/node-http`), не импортирует `server`. См. [hub.md](hub.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `packages/native` | `app` (Node CLI, helper `entry.ts`) + `modules/desktop` (Vue/GTK-палитра). Зависит от `core` (включая `os`), не импортирует `server`. Renderer `@zede/vio` вынесен во внешний репозиторий `Sdju/vio`.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `packages/core`   | Независимые именованные модули: browser-compatible контракты (`launcher`, `project`, `terminal`, `workspace`, `directories`, `ide`, `environment`, `docker`, `devcontainer`, `github`, `git-hosts`, `agents-integration`, `agent-task`, `agent-role`, `agent-job`, `agent-bot`, `agent-preset`, `agent-features`, `agent-widgets`, `agent-answer`, `agent-compaction`, `browser`, `usage-analytics`, `app-update`, `appearance`, `plugins`, `file-icons`, `editor-themes`, `network-mode`, `server-mode`) и Node-only модули (`app-paths`, `os`, `os-posix`, `node-http`), недоступные браузеру и доменным модулям `core`. |
| `packages/cli`    | `app` (точки входа, в т. ч. `desktop.ts` без GTK) → `commands` (независимые обработчики) → `modules` → `common` (пресет `cliLayers`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Инварианты слоёв:

- Модули не импортируют `app`, `pages`, `routes` и `middlewares`. Страницы (`/` → `pages/index.vue`, `/projects/<путь>` → `pages/projects/[...projectPath].vue`, `/gh/projects/owner/repo` → `pages/gh/projects/[...githubPath].vue`, `/settings` → `pages/settings.vue`), маршруты и middleware независимы друг от друга.
- Внешние потребители импортируют только публичный `index.ts` модуля; реализация приватна. Родитель обращается к прямому подмодулю через его `index.ts`; вложенные подмодули недоступны соседям. Циклы зависимостей запрещены, включая type-only (кроме `childImportsParent` — см. ниже).
- Модель проекта (`project`: тип, store, API, маршрут; сценарии читаются/пишутся в `.projector/scenarios.json`, `projects.json` хранит только каталог) отделена от UI каталога (`catalog`), настройки интерфейса — в `preferences`, управление окнами не зависит от `launcher`.
- Отдельного модуля `integrations` нет: `integration-store` хранит `integrations.json` и секреты, `github`/`gitlab`/`docker` изолированы, `git-import` — общее ядро клонирования без знания о хостах. Git-хостинги подключаются через реестр `git-hosts`, а их конкретные реализации собраны в `git-host-kinds` (`server`, `client`).

## Сквозные модули (`transitModules`)

Сквозной модуль — контейнер публичных подмодулей с необязательным приватным общим ядром `_`, объявленный в `transitModules` в `feod.config.mjs`. У контейнера нет собственного `index.ts` и промежуточной папки `modules/`; непосредственные подмодули-адаптеры имеют свои `index.ts`, через которые к ним обращаются внешние потребители и соседи. Приватное ядро `_` доступно только адаптерам своего контейнера в своём корне; межкорневые контракты идут строго через публичные подмодули `core`.

Примеры контейнеров:

- `ui` (`client`) — контейнер публичных частей UI-кита: каждый компонент (`UiButton/`, `UiDialog/` и т.д.), `icons/`, `runtime/`, `commands/` и `sidebar/` имеют собственный `index.ts`, поэтому импорт компонента не загружает весь кит.
- `agents-integration` (`core`, `server`, `client`) — встроенные интеграции Codex, OpenCode, Kimi Code (индикаторы лимитов, polling, кеш); клиентский `catalog` — единый источник дескрипторов агентов.
- `packages/server/modules/agents/` — бэкенды агентов (`acp/`, `codex/`, `opencode/`, `kimi/`, `projector/`, `plugin/`).
- `agent-widgets` (`core`, `client`) — виджеты в ответах агента (см. [agent-widgets.md](agent-widgets.md)).
- `providers` (`core`) — общий каталог моделей и список видов в `catalog/` и `kinds/`, публичные константы видов в `chatgpt/`, `opencode-go/`, `qwencloud/`, `deepseek/`, `openrouter/`; у контейнера нет корневого `index.ts`.
- `provider-kinds` (`server`, `client`) — серверные адаптеры видов (`_/` с общими хелперами, `chatgpt/` с OAuth, `opencode-go/`, `qwencloud/`, `deepseek/`, `openrouter/`, `local/`, `custom/`) и клиентские адаптеры (пресеты, иконки, карточки, quick-add). Общий `providers/` и `provider/` не называют конкретные виды.
- `git-host-kinds` (`server`, `client`) — адаптеры Git-хостингов (`github/`, `gitlab/`): серверный `GitHostAdapter` описывает авторизацию, поиск, клонирование, origin и креды git, HTTP-маршруты и запись токена, клиентский `ClientGitHost` — маршруты, подсказки пути, тексты и команды клонирования. Общий код получает адаптер из реестра `git-hosts` и не импортирует конкретный хостинг.
- `media-adapters` (`server`) — встроенные медиа-адаптеры (`openai/`, `openrouter/`, `qwencloud/`): генерация, синтез, распознавание и фоновые задачи. Ядро `media` и сервис работают через реестр и не знают видов провайдеров; композиция — в `app/media-adapters.ts`.
- `decision-adapters` (`server`) — адаптеры decision-моделей (`openrouter/`): каталог моделей, кодирование вопросов и разбор ответов System One. Ядро `decisions` работает через реестр; композиция — в `app/decision-adapters.ts`.

## HTTP-роутер (`rou3`) и HMR-контракт

- Маршруты в `packages/server/routes/` объявляются через `defineRoute` / `createRouteBuilder` из `modules/api-route` и экспортируют `routes`. Спецификация задаёт `method`, `path`, `access` (`public`/`read`/`write`), опциональные `project`, `body`, `bodyLimit`, `status` и `handler`; `createRouteBuilder` задаёт общие для файла значения по умолчанию. `packages/server/app/api.ts` передаёт определения в `createRouteDispatcher` (`modules/transport`, библиотека `rou3`).
- Обработчик получает `{ req, res, url, method, path, params, signal, body, project }`. Параметры пути декодируются один раз в `defineRoute`; `signal` отменяется при разрыве соединения. Возвращённое значение автоматически отправляется как JSON, а потоковые и бинарные обработчики продолжают работать напрямую с Node `req`/`res`. Роутер допускает один завершающий `/`.
- `modules/transport` ограничивает JSON-тело (по умолчанию 16 MiB), отклоняет не-объекты в `readBody`, добавляет `Cache-Control: no-store` к JSON-ответам и централизованно возвращает `405` с `Allow` для известного пути. `method: ""` нужен только особому fallback OpenAI-шлюза. Маршруты плагинов используют те же чтение тела, JSON, `405` и отмену по закрытию ответа.
- **HMR-инвариант:** роутер пересоздаётся на каждое поколение HTTP-обработчиков и **не владеет** процессами, WebSocket или SSE-подписками. Авторизация (`middlewares`) выполняется до диспетчеризации; потоковые обработчики работают напрямую с Node `req`/`res`.
- **HMR-состояние:** серверные слоты, переживающие перезагрузку модулей, объявляются только через `packages/server/modules/hot-state` (`hotState`, `readHotState`, `setHotState`), что проверяется правилом `projector/no-server-global-this`. Ключи лежат на `globalThis` с префиксом `projector`, `hotStateKeys()` даёт инвентаризацию, `resetHotState()` очищает слоты в тестах.

## Контракты расширяемости

**Главное правило:** общий код (`workspace`, `dock`, `agent`, `settings`) **не содержит** условий по имени агента, типу проекта (`gh:`/`gl:`/локальный) или имени служебной вкладки/раздела. Все отличия выражаются через реестры и контракты.

### Профили workspace (`WorkspaceProfile`)

`packages/client/modules/workspace-api`:

- `WorkspaceProfile` — единственный источник решений: провайдеры данных (`files` с опциональной записью и `snapshots`, `git`, `search`), явные `features` (терминалы, Docker, агент, настройки, сохранение состояния, внешние файлы) и пресет раскладки.
- `WorkspaceCapabilities` выводятся из профиля (`write` ← `files.write`, `git`/`search` ← провайдер, `snapshots` ← `files.snapshots`). Команды объявляют `requires: <capability>`.
- Файловые снимки описывает `FileScope` (`live` | `commit` | `compare`) через единый адаптер `workspaceScopeRequest`.
- `createWorkspaceProfiles` — корень композиции резолверов (локальный HTTP backend, `github-workspace` для `gh:/…`, `gitlab-workspace` для `gl:/<instance>/<path>`). Строки `gh:/…` и `gl:/…` разбираются только в `ProjectRef` (`packages/core/modules/project`).
- Опциональный `files.watch` (`update`, `subscribe`) принадлежит провайдеру (локальный адаптер `local-watch.ts` использует SSE-поток runner); дерево также перечитывается при возвращении фокуса.

### Git-хостинги (`GitHostAdapter`, `ClientGitHost`)

- `ProjectRef` (`packages/core/modules/project`) остаётся единственным местом разбора `gh:/…` и `gl:/…`; `git-host-kinds` только реализуют поведение для своего вида.
- Серверный `GitHostAdapter` отдаёт статус и настройки интеграции, поиск репозиториев, открытие/импорт/клонирование, разбор `origin` локального проекта, креды для fetch/pull/push, назначение секрета и маршруты `/api/integrations/<id>/…`. Диспетчер интеграций и `/api/projects/:id/<host>` генерируются из реестра, поэтому GitLab browsing и write-маршруты живут в адаптере, а не в общем роуте.
- Клиентский `ClientGitHost` описывает маршрут проекта, URL подсказок пути, тексты и команды клонирования, подписи PathBar. `PathBar`, `CloneRepositoryDialog`, `MobileProjectPicker`, `project-route` и `fetchPathSuggestions` читают его из реестра.
- `syncCredentials` адаптера решает, какому хосту и с каким логином отдавать токен; общий `git-sync` только спрашивает адаптеры по очереди. Литералы `github.com`/`gitlab.com` и импорты этих модулей ограничены правилом `git-host-modules` в `feod.config.mjs`.

### Вкладки, сайдбар и раскладка (`TabType`, `SidebarType`, `dock`)

- `TabType` (`workspace-api/tabs.ts`: `id`, `key(params)`, `path`, `title`, `hint?`, `subtitle?`, `read?`, `command?`) + `TabView` (`lib/tab-views.ts`: компонент, `props(tab, host)`, `keepAlive`, `scroll`, `ownKeys`) + `TabBehavior` (`dirty`, `beforeClose`, `save` через `useWorkspaceTabTypes`). Сессия сохраняет `id` и `params`, пропуская неизвестные профилю типы.
- `SidebarType` (`workspace-api/sidebar.ts`) + `SidebarView` (`lib/sidebar-views.ts`): базовые разделы (`files`, `search`, `git`), профильные (`issues`, `docker`), служебные (`profile.utility` → нижняя группа левой полосы: «Работы»/`inbox`, «Hub», «Корзина», плагинные `placement: "aside"`) и правая панель (`rightPanel` → `profile.aside` с секцией `terminals`).
- `dock` владеет только раскладкой панелей и вкладок без знания содержимого. Подмодули `workspace/modules/*` (`git`, `review`, `viewers`, `issues`, `tree`, `trash`) независимы друг от друга и от значений родителя; общие запросы вынесены в `workspace-api`.

### Разделы настроек (`SettingsSection`)

`app-settings/sections.ts` регистрирует разделы через `SettingsSection` (`id`, `title`, `group`, `description`, `keywords`, `component?`, `props?`, вложенные `items`). `SettingsWorkbench` не импортирует владельцев форм; воркспейсы подключают настройки как вкладку `settings:app` через `settingsTabViews`.

### Бэкенды агентов (`AgentBackend`, `AcpDialect`) и клиент агента

- **Сервер:** ядро чата — `packages/server/modules/agent/` (контракт `AgentBackend`, реестр `listAgentBackends()`, запуски, история); оно не называет ни одного агента. Бэкенды живут в сквозном модуле `packages/server/modules/agents/`: `acp/` (общая библиотека ACP и интерфейс `AcpDialect` в `acp/acp-dialect.ts`), `codex/`, `opencode/`, `kimi/` (на `createAcpBackend`), `projector/` (раннер `app/projector-runner.ts`, `parent-only` подмодули `context`, `doctors`, `memory`, `tools` без взаимных импортов и точка композиции в корне), `plugin/` (Cursor, Claude Code и пользовательские плагины; раннер `app/plugin-runner.ts`).
- **Диалект и возможности:** всё нестандартное в ACP живёт в `dialect.ts` (`AcpDialect`); общий маппер `acp-events.ts` и replay не проверяют имя агента или форму `_meta`. Возможности чата приходят через `capabilities` в `/api/agent/controls` (откат файлов ← `rewindFiles`, изменение сессий ← `updateSession`, удаление ← `capabilities.deleteSessions` / `deleteSession`).
- **Регистрация и паритет:** встроенные агенты подключаются в `packages/server/app/agents.ts` (`registerBuiltinAgents`) и `packages/client/app/agents.ts` (`registerBuiltinClientAgents` → `agents-integration/catalog`). `backend.program` совпадает с `terminal.program`. Паритет серверного реестра, клиентского каталога и терминалов проверяет `tests/agent-catalog.test.mjs`.
- **Субагенты и задачи:** единый контракт `packages/core/modules/agent-task` (`agentTaskSchema`, `AgentTaskPatch` в событии `task`); новый агент добавляет разбор в свой адаптер без правки клиента.
- **Чат** находится в `packages/client/modules/chat`. Личный и групповой чаты используют `ChatConversation` и `ChatComposer` из публичного `index.ts`. Модуль отвечает за историю и навигацию, отрисовку ходов и Lens, формы, редактор, диктовку, вложения, цитаты, ссылки и изображения. Настройки конкретного чата передаются через свойства, слоты и события. Общий Markdown-движок остаётся в `markdown`.
- **Клиент агента** разделяет управление сессией и представление чата. В `agent-core` находятся контракты, состояние, сессии, ветки, команды и чтение контролов для ролей/роутеров. В `agent` собирается личный чат и подмодули `settings` (включая матрицу возможностей), `jobs` и `panels`; панель секрета живёт в самом `agent`. Диктовка — подмодуль `chat`. Доверие к Dev Container — подмодуль `docker`. В `agent-bots` остаются состав комнаты, адресация, загрузка сообщений и преобразование ответов ботов в ходы чата.
- **Служебные роли (`packages/core/modules/agent-role`):** встроенные служебные роли без инструментов — `doctor`, `lens`, `judge`, `listener` (media-роль `speech.transcribe` через `server/modules/media/transcribe.ts`) и `commit-message`.

### Провайдеры (`ProviderKindDriver`)

- **Ядро без видов:** `packages/server/modules/providers/` работает через `ProviderKindDriver` (`matchUrl`, `resolveBaseUrl`, `authErrorHint`, `thinkingStyle`, `modelCatalogEntry`/`catalogSource`/`useOpenRouterPrices`, `requiresKey`, `unsupportedBalanceMessage`, `publicMeta`, модель, gateway, OAuth). Встроенные виды собраны в сквозных модулях `provider-kinds` (`core/modules/providers/`, `server/modules/provider-kinds/`, `client/modules/provider-kinds/`); медиа- и decision-адаптеры живут в сквозных модулях `media-adapters` и `decision-adapters` и опираются только на публичные подмодули `core/modules/providers/<kind>`.
- **Единая регистрация:** `packages/server/app/providers.ts` (`registerBuiltinProviders`) разом и идемпотентно регистрирует драйверы, читатели баланса и расхода во всех точках входа (`api.ts`, `plugin.ts`, `projector-runner.ts`, `plugin-runner.ts`). Клиент регистрирует пресеты, иконки, карточки и quick-add через `packages/client/app/providers.ts` (`registerBuiltinProviderExtras`). Паритет всех `BUILTIN_PROVIDER_KINDS` проверяет `packages/server/tests/provider-parity.test.mjs`.
- **Общие контракты:** `@ai-projector/core/modules/providers/catalog/index.ts` (модельный каталог и форматтеры), `@ai-projector/core/modules/providers/kinds/index.ts` (`BUILTIN_PROVIDER_KINDS`, `BuiltinProviderKind`, `ProviderKind`, `isProviderKind`, `DEFAULT_PROVIDER_KIND`). Флаг `AUTOMATIC_COMPACTION` вынесен в `@ai-projector/core/modules/agent-compaction/index.ts`. Домены и URL конкретных провайдеров закреплены правилом `provider-kind-domains` в `feod.config.mjs`.

### Доверие к файлам проекта и атомарная запись

- `packages/server/modules/trusted-project-file`: единая реализация доверия к файлам `.projector/*` (SHA-256 содержимого, `realpath` корня, запрет symlink-выхода, очередь записи, приватная запись trust-файла). Политика при собственной правке: пресеты остаются доверенными, роли сбрасывают доверие, оформление живёт по хешу. Виды доверия регистрируют дескрипторы в `project-trust`.
- `packages/server/modules/atomic-files`: `writeFileAtomic`, `setAsideBroken`, `withFileLock` для настроек и состояния в `$XDG_DATA_HOME/projector`.

## Тематическая документация подсистем

Детали отдельных подсистем вынесены в специализированные документы:

- Возможности агентов (`widgets`, `shared`, `ide` MCP) — [agent-features.md](agent-features.md).
- Навыки, системные навыки и команды-шаблоны — [agent-skills.md](agent-skills.md).
- Служебные и chat-роли агентов — [agent-roles.md](agent-roles.md); постоянные боты, Home Chat, их память и расписания — [agent-bots.md](agent-bots.md); read-only субагент `task` — [agent-task.md](agent-task.md).
- Пресеты старта — [agent-presets.md](agent-presets.md); переопределение запуска ACP — [agent-launch.md](agent-launch.md).
- Виджеты ответа и проектные виджеты `.projector/widgets.json` — [agent-widgets.md](agent-widgets.md).
- Локальные и проектные плагины — [plugins.md](plugins.md).
- Аналитика расхода и `backend.usageLog` — [analytics.md](analytics.md).
- Hub, туннели и поставка пакетов `@ai-projector/{ide,native,hub}` — [hub.md](hub.md), [distribution.md](distribution.md) (`app-update` проверяет `registry.npmjs.org/<пакет>/latest` без автоустановки, кеш `update.json` ~20 ч).
- Реестр команд `ide.*` — [ide-commands.md](ide-commands.md).

## Проверка границ (FEOD и линтер)

Политика задана в `feod.config.mjs` и исполняется `@o-feod/oxlint-structure-plugin` + проектными правилами из `scripts/lint/projector-plugin.mjs` (включая `projector/no-direct-icon-import` и `projector/no-vue-style-src`):

- **Правила структуры:** корни, матрица зависимостей между приложениями, `transitModules`, `parent-only` для подмодулей, публичные `index.ts`, запрет вычисляемых/неразрешённых импортов, запрет циклов (включая type-only).
- **`childImportsParent`:** подмодуль может импортировать **типы** родителя без ложного цикла; value-импорты и циклы между модулями проверяются.
- **`cliLayers`:** `app` → `commands` | `modules` | `common`; `commands` → `modules` | `common`; `common` не импортирует ничего выше.
- **`extra.confine`:** `node:*`, `node-gtk`, `dbus-next`, `node-pty`, `ws` и импорты `@ai-projector/core/modules/{os,app-paths}` разрешены только в `packages/core/modules/{os,app-paths}`; платформенные строки Linux/Windows/macOS — только в соответствующих адаптерах; `node:child_process` — только в `packages/core/modules/{os,os-posix}` (запуск процессов идёт через `os.tools`); домены и константы конкретных провайдеров (`maas.qwencloudapi.com`, `dashscope`, `api.deepseek.com`, `opencode.ai/inference/go`, `chatgpt.com/settings/usage`) — только в их адаптерах `providers/` и `provider-kinds/`; импорты модулей GitHub/GitLab — только в `git-host-kinds` и явно разрешённых точках композиции (`git-host-modules`). Ограничение эвристическое: вычисляемые в рантайме значения и обходные относительные пути оно не перехватывает.
- **Стили Vue-компонентов остаются внутри SFC:** правило `projector/no-vue-style-src` запрещает `<style src="…">` и вынос CSS в отдельный файл через этот синтаксис; стили компонента должны находиться в его блоке `<style>`, чтобы их учитывало правило размера FEOD.
- **`extra.largeFiles`:** файлы > 400 строк (`.vue` > 500 строк всего SFC: `<script>`, `<template>` и `<style>`) обязаны быть в реестре с потолком и планом разбиения; правило падает при росте выше потолка, при снижении (нужно понизить потолок), возврате в порог (удалить запись) или удалении файла. `@o-feod/oxlint-structure-plugin` 0.3.0+ читает Vue SFC целиком с диска, поэтому отдельное правило для Vue не требуется. См. [large-files.md](large-files.md).
- **Исключение для тестов:** файлы вне корней (`tests`, `scripts`, `docs`) исключены через `ignore`. Тесты могут импортировать приватные файлы напрямую (в частности, HMR-тесты импортируют реализацию с query suffix); в production-коде исключений нет.
- **Запуск:** `vp run architecture` (отдельно), блокирующе в `vp run build`, `vp run test`, `vp run check`; в `vp dev` — асинхронно (`checkFeodAsync`, таймаут 60 с) при старте/перезапуске (не на каждый HMR), ошибки пишутся в лог без остановки сервера.

## Системный адаптер и запуск оболочки

- `packages/core/modules/os/index.ts` — единый Node API для CLI, сервера и native. Приватные подмодули `os/modules/{linux,windows,darwin}` и общий POSIX `packages/core/modules/os-posix` не импортируются потребителями напрямую. См. [os.md](os.md).
- **Разделение `ShellLaunch`:** терминал сначала выбирает среду исполнения, затем преобразует `ShellLaunch` в команду оболочки: `os.shellLaunch` для хоста, `bashShellLaunch` для Linux-контейнера. Аргументы PowerShell/хостовой оболочки никогда не переносятся в контейнерный Bash.
- **Dev Container:** последовательность `up` → `exec` запускается через переносимый Node-процесс и `os.tools.ptyCommand`; наличие `/bin/sh` на хосте не требуется.
