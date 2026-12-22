# Локальные и проектные плагины

Справочник контрактов, границ безопасности и ограничений системы плагинов Projector. Для пошаговых примеров создания плагина см. системный навык `packages/server/modules/agents/projector/system-skills/plugins/SKILL.md` и эталоны `plugins/example-ui`, `plugins/cursor`, `plugins/claude-code`.

## Модель доверия и безопасности

- **Нет песочницы:** `projector.server` (CJS) выполняется в процессе сервера с его правами; `projector.browser` (ESM) — на origin страницы (на Hub получает права страницы Hub); `contributes.agents` — запускает внешнюю команду на машине пользователя.
- **Порог включения:** theme-only пакеты включаются сразу; пакеты с `browser`, `server` или `agents` выключены до подтверждения доверия к SHA-256 хешу содержимого.
- **Зависимости `projector.server`:** при `trust` глобального пакета выполняется `npm install --omit=dev --ignore-scripts --no-bin-links` в папку версии (если нет готового `node_modules` без симлинков); `node_modules` входит в хеш доверия.
- **Watcher:** изменение любого файла установленного пакета снимает доверие, выгружает код/агентов и создаёт уведомление («Работы» → «Доверие»).
- **Сборка:** обычный `install`/`install-source` не запускает скрипты. `projector.build` запускается (с немедленным доверием к результату) только по явному `rebuild` или `install-source` с `build: true`.
- **Безопасное копирование:** только обычные файлы и каталоги (симлинки, hardlink, `..`, абсолютные пути запрещены). Для npm/Git: `npm pack --ignore-scripts`, архив ≤ 20 МБ, пакет ≤ 50 МБ / ≤ 5000 файлов; Git — только HTTPS/SSH без hooks, redirects, `file:`/`ext:`, LFS smudge и токенов в URL.

## Проектные плагины (`.projector/plugins`)

Проектный плагин располагается в `.projector/plugins/<папка>/package.json` внутри репозитория и действует только в этом проекте:

- Сканируются только прямые подкаталоги `.projector/plugins/*` с обычным `package.json`; симлинки, вложенные папки и пути вне корня проекта отклоняются.
- Доверие хранится на устройстве в `$XDG_DATA_HOME/projector/project-plugins.json` с привязкой к `realpath` корня проекта (переименование проекта доверие не сбрасывает).
- **Изоляция байтов (кеш):** при подтверждении доверия пакет копируется в `plugins/projects/<project-key>/<package-key>/<hash>/` и исполняется оттуда — правки рабочего дерева не подменяют уже доверенный код, но отзывают доверие уведомлением (включая `git pull` и смену ветки).
- **`.projector/plugins.json` — только намерение репозитория** (`{ "plugins": { "@acme/board": true } }`): никогда не включает и не запускает код без явного доверия на устройстве.
- **Изоляция пространства имён:** ID в каталоге — `project:<project-key>:<package>` (`scope: "project"`). Команды, панели, `api.storage`, агенты (`GET /api/agent/backends?projectId=...`) и HTTP-маршруты (`/api/projects/<project-key>/plugins/<package-key>/...`) изолированы по проекту, поэтому одно и то же имя пакета может существовать и глобально, и проектно.
- **Отличия от глобальных:** нет установки из npm/Git, `rebuild` и автоустановки `node_modules` (`dist` и зависимости должны быть собраны заранее); глобальные темы (секция `appearance` в `settings.json`) и денежные балансы провайдеров (`balances`) не публикуются.

## Манифест `package.json`

Схема строгая (`packages/core/modules/plugins`): неизвестные поля внутри `projector` отклоняются. Максимальный размер любого читаемого JSON-файла — **1 МБ**.

- `name` (обязателен) — lowercase npm/scoped-имя (`pkg` или `@scope/pkg`), ≤ 214 символов. Это ID пакета.
- `version` (обязателен) — semver `x.y.z` (допустимы prerelease/build).
- `keywords` — `["projector-plugin"]` включает пользовательский пакет в поиск каталога npm (пакеты `@ai-projector/*` помечаются как официальные).
- `engines.projector` — опциональный semver-диапазон (`*`, `latest`, сравнения, `^`, `~`, пробелы, `||`).
- В `dependencies`, `optionalDependencies` и `devDependencies` запрещены локальные протоколы `workspace:`, `catalog:`, `file:`, `link:`, `portal:`.
- `projector.apiVersion` (обязателен) — только `1`.
- `projector.build` — команда пересборки исходников (запускается только по явному действию пользователя).
- `projector.server` — путь к собранному CommonJS-модулю (≤ 300 символов); допустим **только** при наличии `agents`, `balances`, `usage` или `http` в `contributes`.
- `projector.browser` — путь к собранному ESM-модулю (≤ 300 символов); обязан лежать **в подкаталоге артефактов** (например, `dist/browser.js`, не в корне пакета), все относительные chunks/ассеты — рядом с ним.
- `projector.contributes` — хотя бы один непустой раздел из: `themes`, `agents`, `balances`, `usage`, `http`, `languages`, `panels`, `tabs`, `settings`.
- Лимиты: до **50** вкладов каждой категории (кроме `http`, ограниченного 1 МБ манифеста), до **20** расширений/имён файлов у языка, до **200** правил грамматики. Локальные `id` уникальны в своей категории; внешние вклады namespaced именем пакета и не заменяют встроенные.

## Декларативные вклады

### Темы (`contributes.themes`)

Поля записи: `id` (`a-z0-9._-`, начинается с буквы/цифры), `title`, `mode` (`dark` | `light`), `tokens` (относительный путь к `.json` без `.`/`..` и симлинков), опционально `description` и `settings` (см. [ui-kit.md](ui-kit.md#настройки-схемы)). Полный ID: `<package>/<theme>`, сохраняется в секции `appearance` файла `settings.json`.

Файл `tokens` — **плоский JSON-объект** без лишних ключей:

- **Обязательные 23 ключа:** `bg`, `bg-2`, `bg-3`, `bg-4`, `bg-sunken`, `canvas`, `line`, `line-strong`, `text`, `text-2`, `muted`, `faint`, `focus`, `accent`, `run`, `err`, `warn`, `info`, `search`, `selection`, `overlay`, `shadow-popover`, `shadow-modal`.
- **Необязательные ключи:** `hover`, `active` (если не заданы — вычисляются от `--text`).
- **Валидация значений:** цвета — hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), `rgb()`/`rgba()`, `hsl()`/`hsla()`, разрешённые формы `color-mix()`; тени — `0 <y>px <blur>px <hex>`. Запрещены URL, `javascript:`, CSS-блоки и произвольные `var()`.
- Ошибка токенов добавляет диагностику и исключает все темы пакета из `availableThemes`. При выключении активной внешней темы UI временно откатывается к тёмной схеме без перезаписи `settings.json`.

### Декларативные ACP-агенты (`contributes.agents`)

Без `projector.server` агент работает как декларативный ACP-агент.

- `id` — уникальный ID бэкенда; `program` по умолчанию равен `id` и не должен конфликтовать с другими агентами/терминалами (коллизия со встроенным даёт диагностику, встроенного не заменяет).
- `command` и `args` — argv-массив без shell-строки, переводов строк и NUL. В `args` подстановка `${plugin}` заменяет её на абсолютный корень пакета без shell (пробелы в пути остаются частью одного аргумента); у проектного плагина это корень доверенной копии в кеше. `command` обязателен без `projector.server` (с `projector.server` опционален — например, для SDK-агентов вроде `claude-code`).
- `icon` — allowlist (`bot`, `code`, `sparkles`, `terminal`) или относительный путь к SVG внутри пакета (проходит санитизацию).
- `defaultFeatures` — список опциональных возможностей чата по умолчанию (например, `["widgets"]`); возможности, запрещающие плагинные умолчания (такие как `ide`), игнорируются.
- `terminal?` (`executable`, `title`), `clientCapabilities?` (передаются в ACP `initialize`).
- `usage?` — `{"kind":"command","command":"...","args":[...],"timeoutMs":10000}`; команда возвращает JSON `{ status, checkedAt, windows }` (окна `rolling`, `weekly`, `monthly`, `daily`, каждое `{ usedPercent, resetsAt?, limited? }`). Ошибка/таймаут дают «лимиты недоступны» без влияния на чат.
- Токенная аналитика без серверного кода — через ACP-уведомление `projector/usage` (`{ input, output, cacheRead, cacheWrite, model?, cost? }`).
- `usageReporting` — необязательные метаданные манифеста. Хост обрабатывает корректные `projector/usage` при любом значении поля и без него. Поле не меняет имя уведомления и не включает сбор данных само по себе.
- **Запрещённые поля в манифесте агента:** `capabilities`, `env`, `secrets`, `dialect`, `extensions`, `forms`, `plan`, `settings`, `shell`.

### Языки, панели, вкладки, настройки (`contributes.*`)

- `languages`: `{ id, title, description?, extensions?, filenames?, priority? (-1000..1000) }` — обязателен хотя бы один из `extensions`/`filenames` (безопасный алфавит).
- `panels`: `{ id, title, description?, placement: "sidebar" | "aside" }` (`sidebar` — левая полоса, `aside` — нижняя служебная группа той же полосы).
- `tabs`: `{ id, title, description? }`.
- `settings`: декларативная схема настроек пакета; поля типа `secret` хранятся в vault хоста и не возвращаются в браузер.

## Точка входа сервера (`projector.server`)

Собранный CommonJS-модуль, экспортирует `createPlugin(api)` (возвращает `{ agents?, balances? }`) или совместимый `createAgents(api)` (возвращает массив `AgentBackend`). Типы — в `packages/server/modules/plugin-api/index.ts` (импортировать только через `import type`).

Что предоставляет `api` v1:

- **Контекст проекта:** у проектного плагина `api.projectId` и `api.projectRoot` содержат id и `realpath` корня проекта (использовать вместо `__dirname`/`process.cwd()`); у глобального — `undefined` (`await api.host.projectRoot(id)`).
- **Агенты и хост:** `api.createAcpBackend(program)`, `api.acp` (`createPlainDialect`, `extendPlainDialect`, `inputOf`, `isOver`, `readCompaction`, `shorten`, `uuidV7Time`), `api.host` (среда без секретов Projector, вложения, история, replay, injector, `sessionListLimit`, `runHosted`), `api.features`, `api.roles`, `api.widgets` (только доверенные), `api.mcp`, `api.network.assertUsageRegion(timeoutMs?)` (ЕС/США, кеш 1 мин), `api.require(specifier)` (из собственного `node_modules`).
- **Лимиты, план, аналитика:** `backend.usage = { kind: "function", read(checkedAt) }` + `backend.usageWindows` (`label`, `shortLabel`, необязательные `group`/`groupShort`, `periodSeconds`) → `/api/agent/usage/<id>`; `backend.plan = { tools }`; `backend.usageLog` (`UsageLogReader`, снимается при выключении); событие `"tool"` может сразу отдавать `kind`, `label`, `paths`.
- **Окна квоты в каскаде:** `backend.selectUsageWindows(selection, availableNames)` возвращает имена окон, из которых расходует квоту выбранная модель. Пустой массив означает, что для модели нет подходящих окон. Когда метод отсутствует, каскад учитывает все полученные окна. Метод работает на сервере и использует уже загруженный снимок квот.
- **Балансы (`contributes.balances` + `api.providers.registerBalance`):** только глобальные; `custom`, `local`, `deepseek`, `openrouter`, `opencode-go`, `qwencloud`, `chatgpt` зарезервированы; таймаут `signal` 10 с; суммы — неотрицательные десятичные строки.
- **Расход и квоты (`contributes.usage` + `api.providers.registerUsageResolver`):** `ProviderUsage` содержит `status`, `period`, `currency`, `spend`, `quotas` (остаток/всего по моделям), `plan`, `credits`, `checkedAt`, `message` и необязательные `windows` (`{ name, label, usedPercent, resetsAt, limited }`, `resetsAt` в Unix-секундах). Хост нормализует ответ, заполняет отсутствующий `windows` пустым массивом и кеширует чтение на минуту (ошибку — на 15 с); ключи и тела upstream-ошибок наружу не попадают.
- **Lifecycle hosted-ходов:** hosted-ход идёт в `packages/server/app/plugin-runner.ts` (entry/хеш/agentId через env). Disable/remove/смена хеша блокируют новые запуски, прерывают активные ходы (`AgentRunOptions.abort`), снимают маршруты и шлют `plugins-changed`. Сохранённые чаты показывают «Агент недоступен» и восстанавливают связь при повторном включении.

### HTTP-маршруты (`contributes.http` + `api.http.register`)

- Префикс: `/api/plugins/<package-key>/<path>` (проектные: `/api/projects/<project-key>/plugins/<package-key>/<path>`). Доступны только при `enabled` + `trusted`.
- Манифест: `{ id, path?, methods?, access? }`. `path` по умолчанию равен `id`, `methods` — `["GET"]` (допустимы `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`).
- Шаблоны `rou3` (`:param`, `:param?`, `*`, `**`, группы, regex). Запрещены `.`/`..`, `%`, `#`, литеральный `\` вне regex-группы и управляющие символы.
- **Зарезервированные пути:** `storage` и `readme` (`readme/**`) под префиксом пакета отклоняются валидатором манифеста. Встроенные `/api/*` всегда имеют приоритет.
- **Режим доступа (`access`):** `projector` (по умолчанию) требует `Origin` на мутации; `local` проверяет только loopback/LAN (для локальных webhook без `Origin` — подпись/токен проверяет сам плагин).
- **Контекст handler (`PluginHttpContext`):** `req`, `res`, `url`, `method`, `path`, `params`, `signal`, `header(name)`, `readBody(maxBytes?)`, `readJson(maxBytes?)`, `json(status, body)`.
  - `readBody`/`readJson` по умолчанию читают до **4 МБ** (`PLUGIN_ROUTE_BODY_DEFAULT` в `packages/server/modules/plugin-routes/index.ts`); можно передать больший `maxBytes`, `Infinity` или читать `req` потоком.
  - Жёсткого таймаута нет: `signal` прерывается при обрыве соединения, поддерживаются долгие ответы и SSE. Если ответ не завершён, сервер отвечает `204`. Необъявленный метод даёт `405` с заголовком `Allow`.
- **Строгая согласованность:** если маршрут объявлен в `contributes.http`, но не зарегистрирован в `createPlugin`, пакет переходит в статус `error` и его маршруты не публикуются.

## Точка входа браузера (`projector.browser`)

Собранный ESM-модуль; экспортирует `default` (или `plugin`) с `{ apiVersion: 1, activate(api) }` (или через `definePlugin`). Типы — `@ai-projector/plugin-api` (`packages/plugin-api/modules/api/index.ts`, через `import type`). Глобального объекта Projector нет; Vue и CodeMirror хост не расшаривает.

**Обязательный инвариант lifecycle:** все регистрации выполняются внутри `activate(api)`, а не на верхнем уровне модуля (браузер кеширует ESM, повторное включение создаёт новый scope). `activate` может быть `async` и возвращать disposer; `api.signal` и `api.onDispose` срабатывают при disable, remove, смене хеша, уходе со страницы и HMR. Падение в середине `activate` автоматически откатывает уже созданные вклады.

Исходники плагина собираются отдельно: установка копирует готовый ESM и не запускает npm scripts. Эталон `plugins/example-ui` собирается командой `vp run build:plugin:example-ui`; его тест копирует исходники и локальную копию SDK во временный каталог вне репозитория и проверяет, что артефакт не импортирует Projector, Vue или CodeMirror.

Возможности `PluginApi`:

- **Панели (`api.panels`) и вкладки (`api.tabs`):** `mount(container, context)` → disposer. Скрытие панели и перенос вкладки сохраняют состояние; закрытие/disable вызывают disposer и прерывают `context.signal`. Workspace автоматически регистрирует `ide.*` для каждой панели/вкладки. `PluginViewContext`: `projectId`, `device`, `signal`, `params`, `assetUrl(rel)`, `commands.run(id, args?)` (Promise результата и ошибки команды editor scope), `workspace.{openFile,openTab}`.
- **Оверлеи и чат:** `api.overlays.register` (слой `shell.overlay`); `api.chat` (`onMessageMount|Update|Unmount`, `getMessages` → `ChatMessageSnapshot`).
- **Команды (`api.commands.register`):** ID начинается с `api.commands.prefix` (`ide.plugin.command.<package-key>.`); обязательны `title` и `description`. Доступны агенту и проектным виджетам (`api.plugins.runCommand`).
- **Языки (`api.languages.register`):** построчные regex-правила `{ pattern, token?, caseInsensitive? }` (без пустого совпадения); хост компилирует `StreamLanguage` и переключает `Compartment` без пересоздания `EditorView`. Приоритет: `priority` → пакет → `id`; fallback — `@codemirror/language-data`.
- **Агенты, темы, настройки, утилиты:** `api.agents.register` (`plan`, `mountUsage`, `toolLabel`), `api.themeSettings.register`, `api.settings` (`get`, `getAll`, `set`, `hasSecret`), `api.storage`, `api.httpUrl(path)`, `api.assetUrl(rel)` (от `dist/`), `api.has(feature)` (`"settings"`, `"storage"`, `"http"`, `"chat.hooks"`, `"chat.data-attrs"`, `"overlays.shell"`, `"notify"`).
- **Уведомления**. Если `api.has("notify")`, браузерный плагин может вызвать `api.notify("Сохранено")` или `api.notify("Не удалось сохранить", "error")`. Непустой текст появляется рядом с фокусом. По умолчанию используется `"success"`. Уведомления исчезают автоматически, их можно закрыть кликом.

## Хранение на диске, `api.storage` и доставка ассетов

- **Корень:** `$XDG_DATA_HOME/projector/plugins`. Layout: управляемые `plugins/packages/<name>/<version>/` (scoped: `plugins/packages/@<scope>/<name>/<version>/`) и прямые `plugins/<folder>/package.json`. Служебные `plugins/packages`, `plugins/data`, `plugins/projects` не сканируются как прямые пакеты; симлинки игнорируются.
- **Состояние (`plugins.json`):** атомарная запись `0600`; повреждённый файл откладывается как `plugins.json.broken-*`. Статусы: `enabled`, `disabled`, `error`, `missing`. Отсутствующая сохранённая версия, конфликт версий без выбранной или дубликат `name@version` дают `error`. Ошибка серверного агента переводит весь пакет в `error` и блокирует его browser-ассеты.
- **`api.storage`:** файл `plugins/data/<package-key>/state.json` (атомарная запись `0600` под блокировкой, битый → `state.json.broken-*`), квота **1 МБ** на пакет. Ключи ≤ 200 символов без управляющих символов; запрещены `__proto__`, `constructor`, `prototype`. Изменения в `plugins/data` не триггерят watcher. Переживает disable и смену версии, удаляется с управляемой установкой. **Не для секретов** (хранится открытым JSON; секреты — в `contributes.settings` типа `secret` или vault интеграций).
- **Ассеты и Hub:** `/api/plugins/assets/<package-key>/<content-hash>/<relative-path>` (`package-key` = base64url имени пакета). Доступен только каталог entry у `enabled` + `trusted` пакета с текущим хешем (`Cache-Control: no-store`, `nosniff`; HTML/симлинки/traversal → `404`). Хеш в пути → относительные chunks наследуют версию. На Hub маршрут идёт через `/api/devices/<id>/plugins/assets/...`; сам Hub код плагинов в Node не исполняет.
- **Основные эндпоинты (`packages/server/routes/api/plugins.ts`):** `GET/POST /api/plugins` (`refresh`, `enable`, `disable`, `trust`, `untrust`, `remove`, `install`, `install-source`, `rebuild`; с `projectId` — проектные), `GET /api/plugins/{search,preview}`, `GET /api/trust-notices`, `GET/PUT/DELETE /api/plugins/<key>/storage`, `GET /api/plugins/<key>/readme[/*]` (только растровые изображения), `GET /api/agent/usage/<id>`.

## Публикация официальных плагинов в npm

`@ai-projector/cursor-agent` и `@ai-projector/claude-code-agent` публикуются отдельно от IDE и друг от друга: их версии не связаны с корневым `package.json`. В tarball входят только `dist/`, `icons/`, README и манифест; исходники и тесты не поставляются.

Первый выпуск имени выполняется локально после `npm login` и требует одноразовый код 2FA:

```bash
vp run build:plugin:cursor
cd plugins/cursor && npm publish --access public

vp run build:plugin:claude-code
cd plugins/claude-code && npm publish --access public
```

После первого выпуска настройте trusted publisher каждого пакета для `Sdju/projector` и workflow `publish-plugins.yml`, затем подтвердите конфигурацию первым OIDC-publish в течение двух дней:

```bash
npm trust github @ai-projector/cursor-agent --file publish-plugins.yml --repo Sdju/projector --allow-publish
npm trust github @ai-projector/claude-code-agent --file publish-plugins.yml --repo Sdju/projector --allow-publish
```

Отдельный workflow `.github/workflows/publish-plugins.yml` запускается тегами `cursor-agent-vX.Y.Z` и `claude-code-agent-vX.Y.Z`, сверяя версию тега с манифестом соответствующего плагина. Через **Actions → Publish agent plugins → Run workflow** можно опубликовать один плагин или оба последовательно. Уже опубликованные версии пропускаются; npm-токены в workflow не используются, нужны только OIDC и `id-token: write`.

## Карта модулей

- `packages/core/modules/plugins` — контракты и валидация манифеста, тем, агентов, HTTP, browser-вкладов и настроек.
- `packages/plugin-api` — публичные типы браузерного API автора (`modules/api/index.ts`).
- `packages/server/modules/plugin-api` — публичные типы серверного API автора.
- `packages/server/modules/plugins` — обнаружение, доверие, установка (папка/npm/Git), сборка, `plugins.json`, `api.storage`, ассеты.
- `packages/server/modules/plugin-routes` — rou3-реестр и диспетчер HTTP-маршрутов плагинов (`PLUGIN_ROUTE_BODY_DEFAULT = 4 МБ`).
- `packages/server/modules/agents/plugin` и `packages/server/app/plugin-runner.ts` — регистрация и hosted-исполнение плагинных агентов.
- `packages/client/modules/plugin-runtime` — загрузка ESM, scope активации, реестры UI/языков/команд/агентов.
- `packages/client/modules/plugins` — страница настроек и IDE-команды (`ide.plugins.*`, `ide.plugin.*`, `ide.project.plugins.*`).

## Фактические ограничения

- Нет песочницы/изоляции (для недоверенного кода нужен отдельный origin/iframe + RPC или изолированный процесс) и нет общего таймаута на HTTP-маршруты плагина в процессе сервера.
- Нет подписи пакетов, проверки доступных обновлений и автообновления установленных версий.
- Нет shared dependencies (Vue/CodeMirror): UI монтируется в обычный DOM, языки ограничены построчным `StreamLanguage` без CM extensions, indent/fold и AST.
- Изменения каталога в другом браузере не пушатся в реальном времени; уже исполненный JS не отзывается до перезагрузки.
- Проектные плагины поднимаются лениво при открытии проекта (не при старте сервера); правка исходников отзывает доверие уведомлением, но уже загруженная копия живёт до следующего чтения каталога. Автоустановки `node_modules`, глобальных тем и `balances` у проектных плагинов нет.

### Граница API v1: оболочка, не ход агента

Плагин встраивается в **оболочку** (тема, язык, панель, вкладка, overlay, команды, HTTP, settings/storage, отдельный агент-бэкенд, usage/balances, guards) и **не** в пайплайн чужого хода. Это ограничение контракта, а не недоделка каталога.

Сейчас у плагина нет:

- регистрации инструментов и секций system prompt текущего агента (`tools.register` / prompt section);
- запуска субагента или задания из серверного API (`jobs` / `runAgent` / хост-LLM `stream`);
- подписки на события хода (tool-call, blocked, job start/end) — только смонтированный текст чата через `api.chat`;
- слотов навигации и страницы настроек хоста (только `contributes.panels` / `tabs` и `shell.overlay`);
- изменяемых файлов пакета (`api.storage` — JSON до 1 МБ);
- декларативной политики в манифесте (`contributes.policy`) и вызова Судьи снаружи.

Каталог, доверие, установка из npm/Git, ACP/hosted-агенты и каркас usage/guards — возможности **хоста**. Их не дублируют третьим пакетом-маркетплейсом и не эмулируют чужой loader (Cordis/DSH). Открытые решения по расширению границы — [plugin-agent-loop.md](in-process/plugin-agent-loop.md).
