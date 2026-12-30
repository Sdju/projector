# Унификация параллельных решений в Projector

Рабочий план по сворачиванию дублирующих и параллельных реализаций в единые высокоуровневые механизмы. Текущие архитектурные границы и уже унифицированные контракты (`atomic-files`, `trusted-project-file`, `git-host-kinds`, `provider-kinds`, `AcpDialect`, `WorkspaceProfile`) описаны в [architecture.md](../architecture.md).

## Сводная карта направлений

| #   | Направление                                                                                          | Что дублируется сейчас                                                                                                                         | Целевой подход                                                                                                                                | Приоритет / риск    |
| --- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1   | [Серверный HTTP-слой](#1-серверный-http-слой)                                                        | 2 HTTP-стека (`transport` vs `plugin-routes`), 41× `accessAllowed`, 50× `no-store`, 22× поиск проекта, 0/80 Zod, статусы по русским регуляркам | Единый `defineRoute` + общий `transport` + типизированные доменные ошибки + `withProject`                                                     | **P0** / низкий     |
| 2   | [Клиентский HTTP и UI-экшены](#2-клиентский-http-слой-и-ui-экшены)                                   | `requestJson` в 12 файлах против 127 сырых `fetch` и ~28 обёрток; `useSectionAction` в 10 файлах против 20 ручных `perform()`                  | Обязательный `requestJson` (с lint-правилом) + `useSectionAction` / `useAsyncResource`                                                        | **P0** / низкий     |
| 3   | [Персистентность, SQLite и `.projector/*`](#3-персистентность-sqlite-и-проектные-конфиги-projector)  | 6+ паттернов JSON-хранилищ, 6 самодельных `tmp+rename`, 2 политики битых файлов, 5 клиентских моделей global-vs-project                        | `JsonCollectionStore`, `ProjectConfigResource<T>` + `useScopedConfig`, `SqliteStore`, запрет самодельного `tmp+rename`                        | **P1** / средний    |
| 4   | [Запуск агентов, фоновые задания и планировщики](#4-запуск-агентов-фоновые-задания-и-планировщики)   | 4 раннера `runAgent()`, 3 прямых LLM-пути, 4 движка фоновых запусков, 2 планировщика                                                           | Единый `executeAgentTurn`, общий `BackgroundScheduler` и единый контракт восстановления фоновых запусков                                      | **P1** / высокий    |
| 5   | [Лимиты, балансы, расход и TTL-кеши](#5-лимиты-балансы-расход-и-ttl-кеши)                            | 4 TTL+dedup кеша (с двойным кешированием), 2 реестра биллинга провайдеров, 3 SQLite-базы расхода + подсчёт в `jobs-live`                       | `createHotTtlCache` с пробросом `fresh`, единый `ProviderQuotaAdapter`, единый sink расхода                                                   | **P1** / средний    |
| 6   | [Realtime, WebSocket, SSE, Watchers и Polling](#6-realtime-websocket-sse-watchers-и-polling)         | 3 серверных WS-сервера, 2 SSE-эмиттера, 6 listener-реестров, 2 `fs.watch`; 3 клиентских WS reconnect, 7+ polling-таймеров                      | Фабрика `createAuthenticatedWsServer`, отказ от legacy-сокетов в пользу `shared-socket`, клиентские `usePolling` и `createReconnectingSocket` | **P2** / средний    |
| 7   | [Удалённые воркспейсы GitHub / GitLab](#7-удалённые-воркспейсы-github-workspace-vs-gitlab-workspace) | Идентичные `releases`, `pipelines`, `tabs`, `RepositoryInfoLoader`, `*Workspace.vue` и половина `source.ts`                                    | Общий `createRemoteGitWorkspaceProfile` и `RemoteGitWorkspace.vue` в `workspace-api` / `integration-api`                                      | **P2** / низкий     |
| 8   | [Схемы, формы и межпакетное дублирование](#8-схемы-формы-и-межпакетное-дублирование)                 | Zod в 3/50 модулей `core`, 3 модели форм/блоков, дубли `isPidAlive`/`instance.json`/launcher-клиентов/cookie-сессий                            | Единые Zod-контракты и примитивы ID в `core`, общий `instance`/launcher-клиент, сворачивание моделей форм                                     | **P2–P3** / средний |

---

## 1. Серверный HTTP-слой

### Текущее состояние и расхождения

1. **Два параллельных HTTP-стека:**
   - `packages/server/modules/transport/implementation.ts` + `router.ts` + `packages/server/app/api.ts` (встроенный API): `readBody(req, maxBytes = Infinity)` без дефолтного лимита размера, без pre-check `Content-Length`, без drain при `413`, кастует `JSON.parse(raw) as Record<string, unknown>` (пропуская массивы, `null` и примитивы); `json()` не выставляет `Cache-Control: no-store`; нет централизованного `405 Method Not Allowed` и `AbortSignal`.
   - `packages/server/modules/plugin-routes/index.ts` (API плагинов): заново реализует диспетчеризацию `rou3`, `readBody` (дефолт 4 MiB, проверка `Content-Length`, drain при `413`), `readJson` (`400` на невалидный JSON), `json` с `Cache-Control: no-store`, `AbortSignal` при разрыве соединения, централизованную проверку `accessAllowed()` и `405 Allow`.
2. **Повторяющийся бойлерплейт в 80 файлах `packages/server/routes/api/`:**
   - `accessAllowed` / локальный `pageOnly` скопированы вручную в **41 из 80** файлов (в т. ч. `agent-presets.ts`, `agent-project-roles.ts`, `agent-project-widgets.ts`, `projects/[id]/appearance.ts`, `agent-bots.ts`).
   - `res.setHeader("Cache-Control", "no-store")` — вручную в **50 из 80** файлов.
   - `packages/server/app/api.ts:199` уже мапит `HttpError`, но **9 файлов** всё равно заворачивают обработчики в лишний `try { ... } catch { if (e instanceof HttpError) throw e; throw new HttpError(400, ...); }`.
3. **Маппинг HTTP-статусов регулярками по русским текстам ошибок:**
   - `packages/server/routes/api/agent-routers.ts:135,151` — `message.startsWith("Неизвестный") ? 404 : 400`.
   - `packages/server/routes/api/agent-bots.ts:55-68` и `packages/server/routes/api/agent-bot-work.ts:27-37` — скопированные `botAction`/`workAction`, проверяющие `endsWith("не найдено")` → `404` и `/уже есть ожидающий запуск|не ждёт ответа|.../` → `409`.
   - `packages/server/routes/api/agent-jobs.ts:146,174,195,235-236` — регулярки `/ещё работает|уже занята/`, `/Дождитесь|уже занята/`, `/Проект не найден/` → `409` / `404`.
4. **Разнобой в резолвинге проекта:**
   - **19 файлов** вызывают `findProject()` / `loadProjects()` напрямую; **3 файла** (`agent-presets.ts`, `agent-project-roles.ts`, `agent-project-widgets.ts`) определяют локальный `projectIdOf()`.
   - `requireProject({ res, params })` скопирован дословно в `projects/[id]/index.ts:46`, `projects/[id]/workspace.ts:34`, `projects/[id]/workspace-read.ts:42`.
   - Несогласованность поведения:
     - URL: `/api/projects/:id/appearance`, но `agent-presets`, `agent-project-roles`, `agent-project-widgets` передают `projectId` в query (`GET`/`DELETE`) или body (`POST`/`PUT`).
     - Статус при отсутствии проекта: `404` в `projects/[id]/*`, но `400` в `agent-presets.ts`, `agent-project-roles.ts`, `agent-project-widgets.ts`, `projects/[id]/appearance.ts` и `agent-bots.ts:44`.
     - Порядок проверок: `projects/[id]/workspace.ts`, `workspace-read.ts`, `terminals.ts` ищут проект _до_ `accessAllowed`, а `canvases.ts` и `site.ts` — _после_.
     - Декодирование: `projects/[id]/site.ts:22` делает `decodeURIComponent(params.id)`, остальные `projects/[id]/*` берут сырой `params.id`.
5. **Валидация тела:** **0 из 80** роутов используют Zod; везде ручные `asString`, `typeof body.x !== "boolean"`, проверки на plain object.

### Целевой подход

1. **Объединить низкоуровневый транспорт** (`modules/transport`): перенести туда лимит тела, pre-check `Content-Length`, drain на `413`, строгий `readJsonObject` / `readJsonSchema(req, zodSchema)`, `Cache-Control: no-store` по умолчанию для API-ответов (с opt-out для кешируемых ассетов) и `AbortSignal`. `plugin-routes` должен переиспользовать эти примитивы вместо дублирования.
2. **Ввести декларативный `defineRoute` / `defineRoutes`** в `modules/transport` (или `modules/http`):
   - `access`: `"public" | "read" | "write"` (выполняется _до_ резолвинга проекта и чтения тела).
   - `project`: `false | "param" | "query-or-body"` (единый резолвинг проекта, всегда `404` при отсутствии, единое декодирование `:id`).
   - `body`: опциональная Zod-схема (`400` при ошибке валидации).
   - `cache`: `"no-store"` по умолчанию.
3. **Ввести типизированные доменные ошибки** (например, `DomainError` / `NotFoundError` / `ConflictError` / `ValidationError` или `HttpError` с кодами в `modules/transport` / `modules/http`) и заменить ими проверки по русским строкам в `agent-routers`, `agent-bots`, `agent-bot-work`, `agent-jobs`.

### План миграции

- [x] Усилить `packages/server/modules/transport`: лимит тела, `readJsonObject`, `no-store` по умолчанию, `AbortSignal`, `405` при необходимости; перевести `plugin-routes` на общие хелперы.
- [x] Добавить `defineRoute`, `requireProject` (единый хелпер) и типизированные ошибки `404`/`409`/`400`.
- [x] Убрать парсинг русских сообщений об ошибках в `agent-routers.ts`, `agent-bots.ts`, `agent-bot-work.ts`, `agent-jobs.ts`.
- [x] Перевести CRUD+trust роуты (`agent-presets`, `agent-project-roles`, `agent-project-widgets`, `projects/[id]/appearance`) на единый фабричный билдер (связано с п. 3).
- [x] Поэтапно перевести остальные роуты `routes/api/*` на `defineRoute` и выровнять статус `404` + порядок `accessAllowed` → `findProject`.

---

## 2. Клиентский HTTP-слой и UI-экшены

### Текущее состояние и расхождения

1. **HTTP-запросы:**
   - `packages/client/common/utilities/request-json.ts` (`requestJson`) уже обрабатывает `deviceUrl()`, `cache: "no-store"`, `204` + `discardResponseBody`, безопасный text→JSON парсинг, извлечение серверного `error` и `error.status`, но используется только в **12 файлах**.
   - В `packages/client/modules` и `packages/client/common` насчитывается **127 прямых вызовов `fetch(` в 85 файлах** и **~28 локальных обёрток**, большинство из которых теряют `deviceUrl()`, `cache: "no-store"` или падают с `SyntaxError` на не-JSON `5xx`:
     - 6 дословных копий `async function request<T>(url, init)`: `runner/api/client.ts:3`, `project/api/client.ts:6`, `provider/api/client.ts:9`, `media/api/client.ts:9`, `provider-kinds/chatgpt/api.ts:3`, `onboarding/api.ts:10`.
     - Доменные обёртки: `hub/client.ts`, `docker/client.ts`, `docker/modules/devcontainer/client.ts`, `integration-api/client.ts`, `plugins/client.ts`, `project-plugins/api.ts`, `plugin-runtime/catalog.ts`, `app-update/client.ts`, `canvas/api.ts`, `appearance/model/project-settings.ts`, `workspace-api/local.ts`, `workspace-api/transport.ts`.
     - Смешанный стиль внутри одного модуля: `agent-bots/api/work.ts:4` (локальный `call`), `agent/modules/settings/api/{mcp,launch,hooks,web,memory}.ts` (5 локальных `call`) + raw `fetch` в `features.ts`/`skills.ts`; `agent-core/api/{client,jobs,chats,runs,controls,lens,repair,sessions}.ts`; `agent-roles/model/resources.ts:25` (`readJson`).
     - Сырые `fetch` прямо в Vue-компонентах: `appearance/ui/ProjectAppearanceSettings.vue`, `appearance/ui/FrozenGlassSettings.vue`, `launcher/AppearanceSettingsSection.vue`.
2. **Обёртки состояния `busy` / `error` / `try-catch-finally`:**
   - `packages/client/modules/ui/runtime/use-section-action.ts` используется в **10 файлах**, тогда как **20 других файлов** вручную дублируют `async function perform(...)`:
     - `agent-presets/model/settings.ts:77`, `agent-roles/model/{roles,project-roles}.ts`, `agent-bots/model/{use-bot-actions,work-list}.ts`, `agent-bots/ui/AgentBotRoutines.vue:101`, `plugins/model.ts:90`, `project-plugins/model/settings.ts:20`, `project-widgets/model/settings.ts:25`, все 6 файлов `agent/modules/settings/model/{launch,judge,mcp,hooks,memory,web}-settings.ts`, `network/{model,gateway-model}.ts`, `docker/model.ts:80`, `agents-integration/antigravity/model/skill.ts:20`, `workspace/modules/git/lib/sync-commands.ts:53`.
3. **Singleton-каталоги с дедупликацией загрузки:**
   - `agent-roles/model/roles.ts:52-88`, `agent-routers/model/routers.ts:22-56`, `agent-bots/model/bots.ts:10-32` повторяют `reactive({ data, loaded, error })` + модульный `let loading: Promise | undefined`.
   - `controlsByAgent = new Map<string, RoleControl[]>()` дублируется в `agent-roles/model/roles.ts:59` и `agent-routers/model/routers.ts:28`.

### Целевой подход

1. **Сделать `requestJson` (и при необходимости `requestVoid` / `requestText` / `requestBlob` рядом в `request-json.ts`) единственным HTTP-клиентом** для `packages/client`.
2. **Закрепить правилом в `scripts/lint/projector-plugin.mjs`** запрет прямого `fetch(` в `packages/client/modules/` (с явным allowlist для стриминга `agent-core/api/stream.ts` и бинарных/SSE-исключений), по аналогии с `projector/no-direct-icon-import`.
3. **Унифицировать `useSectionAction` и добавить `createSingletonResource`** (в `modules/ui/runtime` или `common`) для кеширования каталогов с in-flight dedup и единого сброса/ошибки.

### План миграции

- [ ] Расширить `request-json.ts` (поддержка опционального `signal`, кастомных заголовков, `requestVoid`/бинарных ответов, если нужно текущим обёрткам).
- [ ] Заменить 6 verbatim-копий `request<T>` и доменные обёртки (`hub`, `docker`, `plugins`, `appearance`, `agent-core`, `agent/modules/settings`, `agent-bots`, `workspace-api`).
- [ ] Убрать прямые `fetch` из `.vue`-компонентов в соответствующие `api`-модули.
- [ ] Добавить lint-правило запрета прямого `fetch` в `packages/client/modules/`.
- [ ] Перевести 20 ручных `perform()` на `useSectionAction`, а 3 singleton-каталога + `controlsByAgent` — на общий `createSingletonResource`.

---

## 3. Персистентность, SQLite и проектные конфиги `.projector/*`

### Текущее состояние и расхождения

1. **6+ параллельных способов хранить JSON на сервере:**
   - `settingsSection()` (`settings.json`) — 7 модулей (канонический вариант для простых секций).
   - Отдельные `createJsonStore()` — 13 модулей (+ 2 корневых), повторяющих проверку `version: 1`, `InvalidJsonDataError`, генерацию ID (`randomBytes`), дедупликацию и array CRUD. `project-plugins/state.ts` хранит trust-хеши в `project-plugins.json`, а не в `trust.json`.
   - `packages/server/modules/agent/state-file.ts` (`readStateFile`, 4 потребителя: `agent-runs.ts`, `jobs-store.ts`, `recent-runs.ts`, `run-record.ts`) — собственные type-guards и **противоположная политика битых файлов**: вызывает `setAsideBroken()` прямо на _чтении_, тогда как `createJsonStore` никогда не мутирует диск на чтении и откладывает битый файл только на _записи_.
   - Ручные `readFile` + `writeFileAtomic` (7 модулей: `projects/store.ts`, `providers/provider-file.ts`, `plugins/settings.ts`, `plugins/storage.ts`, `app-update/cache.ts`, `agent-mcp/index.ts`, `agents/projector/modules/tools/projector-hooks.ts`) — последние 3 работают без `withFileLock`.
   - **6 самодельных `tmp + rename` в обход `atomic-files`** (без `fsync`, Windows-retry, очистки временного файла и `withFileLock`):
     - `packages/server/modules/project-appearance/index.ts:123-128`
     - `packages/server/modules/projects/scenarios.ts:44-50` (плюс дублирует `outside()` + `realpath()` защиту от symlink-выхода из `trusted-project-file/project-file.ts`)
     - `packages/server/modules/hub/hub.ts:155-161` (статический `.tmp`)
     - `packages/server/modules/openai-gateway/config.ts:94-99` (`.${process.pid}.tmp`)
     - `packages/server/modules/access/password.ts:61`
     - `packages/server/modules/browser/key.ts:36`
     - _(+ `packages/hub/modules/access/store.ts` делает свой `writeFileSync` + `renameSync`)._
2. **Дублирование SQLite-обвязки:**
   - 6 прикладных БД (`agent/history-store.ts`, `agent-routines/db.ts`, `canvas/index.ts`, `provider-kinds/chatgpt/credential-lock.ts`, `spend/store.ts`, `usage-analytics/store.ts`).
   - `history-store.ts`, `spend/store.ts` и `usage-analytics/store.ts` копируют `databases = new Map<string, DatabaseSync>()`, `ensureColumn()` и `compact()`.
3. **Глобальные vs проектные конфиги `.projector/*` и доверие:**
   - Сервер: `agent-presets/store.ts` vs `project.ts` и `agent-roles/store.ts` vs `project.ts` дублируют ID-генерацию, парсинг массивов, валидацию и CRUD.
   - `agent-presets/project.ts`, `agent-roles/project.ts`, `project-appearance/index.ts`, `project-widgets/index.ts` повторяют одну и ту же обёртку вокруг `createTrustStore` + `readTrustedProjectFile` + `setProject*Trust`.
   - `workflows/trust.ts` и `project-plugins/trust.ts` используют дескрипторы `trusted-project-file`, но каждая сама реализует рекурсивный обход директории, защиту от symlink и агрегатный SHA-256 (`scanWorkflowDirectory` vs `scanProjectPlugins`); `plugins/trust.ts` реализует третий вариант (`hashPackage` + LRU).
   - `agent-mcp/index.ts` (`.mcp.json`) и `projector-hooks.ts` (`.projector/hooks.json`) вручную мержат user+project JSON мимо `trusted-project-file`.
   - Клиент: **5 разных реализаций** global-vs-project scope (`agent-presets/model/settings.ts` единый стор по ключу, `agent-roles` два стора, `plugins` vs `project-plugins` два модуля, `appearance` vs `project-settings`, `project-widgets` с копипастой `data/trusted/file/exists/problem/busy/error` + `ide.project.*.trust`).

### Целевой подход

1. **Закрыть все обходы `atomic-files`:** перевести 6 самодельных `tmp+rename` и 7 ручных `writeFileAtomic` на `atomic-files` / `createJsonStore`; выровнять политику битых файлов в `agent/state-file.ts` (или сделать её явной опцией `createJsonStore`). Добавить `writeFileAtomic` в `core` или shared-модуль, чтобы им пользовался и `packages/hub`.
2. **Добавить `createCollectionStore<T>`** поверх `createJsonStore` (единый `version: 1`, ID, dedup, CRUD) и **`createSqlitePool`** (кэш соединений, `ensureColumn`, `compact`, `hotState`-сброс).
3. **Ввести `ProjectConfigResource<T>`** поверх `trusted-project-file`:
   - На сервере: общий хелпер для файлов и директорий (включая единый `hashTrustedDirectory` с защитой от symlink для `workflows`, `project-plugins`, `plugins`) + фабрика CRUD/trust-роутов.
   - На клиенте: единый composable `useTrustedProjectResource<T>` (с `data`, `trusted`, `file`, `exists`, `problem`, `load`, `setTrust` и регистрацией команды `ide.project.<kind>.trust`).

### План миграции

- [ ] Заменить все 6 самодельных `tmp+rename` на `writeFileAtomic` + `withFileLock` (и переиспользовать `trusted-project-file/project-file.ts` в `projects/scenarios.ts`).
- [ ] Согласовать политику `agent/state-file.ts` с `createJsonStore` и перевести оставшиеся ручные `writeFileAtomic`-сторы на `createJsonStore` с явной блокировкой.
- [ ] Вынести общий SQLite-хелпер (`ensureColumn`, `compact`, пул `DatabaseSync`) и перевести `history-store`, `spend/store`, `usage-analytics/store`.
- [ ] Вынести `hashTrustedDirectory` и общую обёртку `ProjectConfigResource<T>` (перевести `agent-presets`, `agent-roles`, `project-appearance`, `project-widgets`, `project-plugins`).
- [ ] Вынести клиентский `useTrustedProjectResource<T>` и убрать копипасту из `project-widgets`, `agent-roles/project-roles`, `agent-presets`, `project-plugins`, `appearance/project-settings`.
- [ ] Оценить включение `.mcp.json` и `.projector/hooks.json` в единый контур `trusted-project-file` (связано с [plugin-tool-guards.md](plugin-tool-guards.md)).

---

## 4. Запуск агентов, фоновые задания и планировщики

### Текущее состояние и расхождения

1. **4 параллельных пайплайна запуска `runAgent()`** внутри `packages/server/modules/agent/`:
   - `run-request.ts` (`serveRun`) — интерактивный ход чата.
   - `chat-turn.ts` (`runHeadlessChatTurn`) — headless-ход (для `agent-routines/runner.ts` и `group-turn.ts`).
   - `chat-resume.ts` (`executeResume`) — авто-продолжение после сброса квоты.
   - `jobs-run.ts` (`drive`) — фоновый `AgentJob` (также вызывается из `workflows/context-agent.ts`).
   - Все 4 независимо собирают `createRun`, `trackRun`, `createJudgeContext`, `createApprovalBridge`/`createJudgedApproval`, сбор событий (`collectRunResult`/`onEvent`), вызов `runAgent` и очистку истории/рана.
2. **3 параллельных прямых single-turn LLM-пути** (мимо `runAgent`):
   - `workflows/context-llm.ts` (`executeLlmStep`: `quietChatModel` + `generateProviderText` + `recordTaskSpend`).
   - `judge/verdict.ts` (то же + свой 10m/100-entry SHA-256 `Map` кеш + regex-парсер JSON).
   - `decisions/service.ts` (`decide`: `decisionAdapter` или `evaluateViaChat` + `sharedDecisionCache` + `recordMediaSpend`).
3. **4 параллельных движка фоновых запусков** со своими `hotState`-реестрами, сторами, отменой и восстановлением после рестарта:
   - Live Runs (`agent/agent-runs.ts` + `agent/run-hub.ts`).
   - Background Jobs (`agent/jobs.ts` + `jobs-live.ts` + `jobs-store.ts` + `jobs-retention.ts`).
   - Workflows (`workflows/runner.ts` + `run-state.ts` + `store.ts` + `stale.ts`).
   - Routines / Wakes / Bot Groups (`agent-routines/scheduler.ts` + `runner.ts` + `group-runner.ts` + `wake-scheduler.ts` + `db.ts`, где 3 отдельных пути `recoverInterrupted*`).
4. **2 отдельных фоновых планировщика:**
   - `agent-routines/scheduler.ts:381` (15s `setInterval` для cron/interval, delayed wakes и `onJobFinished`).
   - `agent/chat-resume.ts:327` (отдельный `setInterval` для отложенного продолжения чатов после лимита).
5. **Дублирование разрешения маршрутов (`agent-routers`):**
   - `agent-roles/store.ts` использует `hotState`-хук `configureServiceRouteResolver`, а `workflows/context-llm.ts`, `agent-routines/runner.ts` и `agent-routines/group-turn.ts` вызывают `resolveOptionalRoute()` напрямую с разной логикой мержа selection.

### Целевой подход

1. **Единый `executeAgentTurn` в `packages/server/modules/agent/`:** вынести общую оркестрацию хода (`createRun`, `trackRun`, judge, approval policy, сбор результата/usage, cleanup) в одну функцию, параметризованную стратегиями: `sink` (SSE / `run-hub` / headless / job-journal), `approvalPolicy` (interactive / judged / auto), `onFinish`.
2. **Единый `generateStructuredText` / `runServiceLlmCall`** для single-turn вызовов (`workflows/context-llm`, `judge/verdict`, `decisions/service`) с общей записью расхода, опциональным кешем и Zod-разбором ответа.
3. **Единый `BackgroundScheduler`:** объединить тики `agent-routines/scheduler.ts` и `agent/chat-resume.ts` (и будущие cron/бюджеты из [bots.md](bots.md) и [workflow-alternatives.md](workflow-alternatives.md)) в один планировщик с поддержкой `hotState` и аккуратным `dispose()`.
4. **Сближение `stale`-восстановления** между `agent-runs`, `jobs`, `workflows` и `agent-routines` (связано с [agent-errors.md](agent-errors.md)).

### План миграции

- [ ] Выделить `executeAgentTurn` и перевести на него `chat-turn.ts` и `chat-resume.ts` (как самые близкие), затем `run-request.ts` и `jobs-run.ts`.
- [ ] Выделить общий хелпер `runServiceLlmCall` и перевести на него `workflows/context-llm.ts` и `judge/verdict.ts`.
- [ ] Объединить планировщики `agent-routines/scheduler.ts` и `agent/chat-resume.ts` в общий scheduler.
- [ ] Унифицировать разрешение маршрута и мерж selection (`resolveAgentSelection`) для `agent-roles`, `workflows`, `agent-routines`.

---

## 5. Лимиты, балансы, расход и TTL-кеши

### Текущее состояние и расхождения

1. **4 отдельных TTL + in-flight dedup кеша (плюс баг двойного кеширования):**
   - `packages/server/modules/agents-integration/_/usage-cache.ts` (`createUsageCache`, 60s TTL + `pending` dedup) — используется в `codex/usage.ts`, `kimi/usage.ts`, `opencode/usage.ts`.
   - `packages/server/modules/usage-watch/index.ts` (`readWatchedUsage`, 10m TTL + 30m/60m/2h backoff + `pending` dedup + таймер) — вызывает `agent-usage`, который вызывает `agents-integration`. При вызове `readWatchedUsage(..., { fresh: true })` сбрасывается только внешний кеш, но запрос может всё равно попасть во внутренний 60s `createUsageCache`.
   - `packages/server/modules/providers/balance.ts` (`hotState`, 60s/15s TTL, LRU 32, SHA-256 ключ, `pending` dedup).
   - `packages/server/modules/providers/usage.ts` (копия кеша `balance.ts`, но в обычном `new Map()` вместо `hotState`, из-за чего сбрасывается при HMR иначе).
2. **2 параллельных реестра биллинга провайдеров:**
   - `providers/balance-registry.ts` + `balance.ts` (DeepSeek, OpenRouter → `entries: [{ currency, total, granted, toppedUp }]`).
   - `providers/usage-registry.ts` + `usage.ts` (OpenCode Go, QwenCloud → `spend, quotas[], windows[], credits, plan`).
   - Потребители вроде `packages/server/modules/agent-routers/quota.ts` вынуждены обрабатывать две модели раздельно (`remainingPercentOf` vs `balanceNumberOf`).
3. **3 раздельные SQLite-базы + 4-й подсчёт в памяти:**
   - `spend/store.ts` (`spend.sqlite`, `task_samples`) — служебные и медиа-вызовы.
   - `usage-analytics/store.ts` (`analytics.sqlite`) — журналы внешних CLI-агентов + временные ряды лимитов/балансов.
   - `agent/history-store.ts` + `usage-history.ts` (`history.sqlite`) — расход ответов чата.
   - `usage-analytics/overview.ts` склеивает все 3 источника на чтении; отдельно `agent/jobs-live.ts` сам суммирует `job.usage` и `job.sessionCost` из live-событий.

### Целевой подход

1. **Единый `createHotTtlCache<K, V>`** (с поддержкой `hotState`, maxEntries/LRU, разных TTL для success/error, in-flight dedup и флагом `fresh`) — использовать в `providers/balance`, `providers/usage`, `agents-integration`, `judge/verdict` и убрать двойное кеширование между `usage-watch` и `agents-integration` (пробрасывать `fresh` или оставить один слой кеша).
2. **Объединить `balance-registry` и `usage-registry`** в единый контракт `ProviderBillingSnapshot` / `ProviderQuotaAdapter` (у которого есть опциональные `balances[]`, `windows[]`, `quotas[]`, `credits`), чтобы роутеры и UI работали с одной моделью. См. также [plugin-provider-usage.md](plugin-provider-usage.md).
3. **Зафиксировать единый контракт записи расхода** (связано с [analytics-agent-logs.md](analytics-agent-logs.md)), чтобы не плодить 4-й/5-й аккумулятор для jobs/workflows/bots.

### План миграции

- [ ] Реализовать `createHotTtlCache` и перевести на него `providers/balance.ts`, `providers/usage.ts` (заодно переведя `usage.ts` на `hotState`), `agents-integration/_/usage-cache.ts`, `judge/verdict.ts`.
- [ ] Исправить двойное кеширование `usage-watch` → `agents-integration` (проброс `fresh` или единый слой кеширования).
- [ ] Спроектировать и внедрить объединённый `ProviderBillingSnapshot` поверх `balance-registry` и `usage-registry`; упростить `agent-routers/quota.ts`.

---

## 6. Realtime, WebSocket, SSE, Watchers и Polling

### Текущее состояние и расхождения

1. **Серверные WebSocket (3 отдельных `WebSocketServer`):**
   - `packages/server/modules/terminal/socket.ts` (`/api/terminal/socket`)
   - `packages/server/modules/terminal-control/socket.ts` (`/api/terminal/control`)
   - `packages/server/modules/terminal-control/shared-socket.ts` (`/api/terminal/shared` — уже мультиплексирует terminal data, terminal control и `events`, перекрывая оба предыдущих)
   - Все 3 дублируют `new WebSocketServer({ noServer: true })`, проверку URL/токена, `protectLanSockets`, `WeakSet<WebSocket> alive`, 30s `setInterval` ping/pong, `server.on("upgrade")` и `dispose()`.
2. **Серверные SSE и PubSub:**
   - 2 независимых SSE-эмиттера: `events/implementation.ts` (`attachSse` с 25s keepalive) и прямой `text/event-stream` в `agent/run-request.ts:120-210` (ветка `!viaEvents`).
   - 6 отдельных in-memory listener-реестров (`events`, `processes`, `terminal/session-state`, `access/password`, `agent/jobs-live`, `agent/run-hub`) + 3 отдельных debounced `broadcastEvent` (`agent/change-events.ts`, `workflows/run-state.ts`, `workspace/watcher.ts`).
3. **Серверные `fs.watch` (2 независимых менеджера):**
   - `packages/server/modules/workspace/watcher.ts` (нерекурсивный per-client, debounce, фильтр `.projector-`, обработка `ENOSPC`/`EMFILE`, аудит trust-файлов).
   - `packages/server/modules/plugins/watch.ts` (рекурсивный + fallback на родительскую папку, 400ms debounce, re-entrancy guard).
4. **Клиентский reconnect и polling:**
   - **3 независимых WS reconnect-цикла с экспоненциальным backoff:** `realtime/realtime.worker.ts:37-38,165-169`, `terminal/lib/control.ts:20-21,112-113`, `terminal/ui/TerminalView.vue:63-64,262-273`.
   - **7+ разрозненных polling-таймеров:** `agents-integration/_/use-usage-polling.ts` (единственный visibility-aware + `live-sync`), `hub/HubConsole.vue:151` (5s), `hub/HubSettings.vue:155` (3s), `agent-bots/ui/BotGroupChat.vue:109` (1s), `workspace/modules/review/lib/review-agent.ts:105` (2s), `agent-routers/ui/AgentRouterSettings.vue:225`, `widget-runtime/project-widget.ts:240`.
   - Логика debounced-перезагрузки из `agent-bots/model/work-list.ts:43` (`useBotWorkList`) дословно продублирована в `agent-bots/ui/AgentBotRoutines.vue:97`.
   - UI-часы разделены между `@vueuse/core` (`useNow` + `useIntervalFn` в `analytics`, `agents-integration`) и сырым `setInterval` (`workflows/ui/WorkflowAgents.vue`, `agent-core/lib/elapsed.ts`, `GitHistory.vue`, `GitBranchPicker.vue`).

### Целевой подход

1. **Сервер:** вынести фабрику `createAuthenticatedWsServer` (auth, `protectLanSockets`, heartbeat, `upgrade`, `dispose`) и/или завершить миграцию клиентов на `/api/terminal/shared` с выводом legacy-сокетов и ветки `!viaEvents` в `agent/run-request.ts`. Вынести общий `createDebouncedBroadcast`.
2. **Клиент:**
   - Общий composable `usePolling(fn, { intervalMs, pauseWhenHidden, immediate, resetOnEvents })` (с интеграцией `projector:*`-событий) для замены всех 7+ таймеров.
   - Общий `createBackoffReconnect` для WS-клиентов.
   - Переиспользовать `useBotWorkList` в `AgentBotRoutines.vue`.

### План миграции

- [ ] Вынести `createAuthenticatedWsServer` и `createDebouncedBroadcast` на сервере; оценить удаление legacy WS-эндпоинтов и прямой SSE-ветки `!viaEvents` (если нет внешних потребителей).
- [ ] Добавить клиентские `usePolling` и `createBackoffReconnect`, перевести на них `HubConsole`, `HubSettings`, `BotGroupChat`, `review-agent`, `AgentRouterSettings`, `project-widget`, `terminal/lib/control.ts`, `TerminalView.vue`.
- [ ] Убрать дублирование `useBotWorkList` в `AgentBotRoutines.vue` и унифицировать UI-таймеры через `@vueuse/core`.

---

## 7. Удалённые воркспейсы (`github-workspace` vs `gitlab-workspace`)

### Текущее состояние и расхождения

При наличии `git-host-kinds` и части хелперов в `workspace-api/` модули `packages/client/modules/github-workspace` (9 файлов, ~740 LOC) и `packages/client/modules/gitlab-workspace` (13 файлов, ~1 297 LOC) по-прежнему содержат крупное дублирование:

- **100% идентичны:**
  - `github-workspace/releases.ts` и `gitlab-workspace/releases.ts` (21 LOC, отличие — 1 слово в JSDoc).
  - `github-workspace/pipelines.ts` и `gitlab-workspace/source.ts:110-126` (маршрутизация `pipelines`/`pipeline`/`job` + проверка положительного safe integer `id`).
  - `github-workspace/ui/GithubRepositoryInfoLoader.vue` и `gitlab-workspace/ui/GitlabRepositoryInfoLoader.vue` (26 LOC).
- **Почти идентичны:**
  - `tabs.ts` (`issueTab`, `pipelineTab`, `jobTab`, `releaseTab` совпадают; отличаются только заголовок `PR`/`MR` и `discussionTab` у GitHub).
  - `client.ts` (одинаковые биндинги `readRepository`, `readFile`, `readIssues`, `readIssue`, `readPipelines`, `readPipeline`, `readJob`, `readReleases`, `readRelease` поверх `createBrowseReader`).
  - `source.ts` (355 vs 331 LOC): дублируются `create*ConnectionProfile`, `create*EnabledLocalProfile`, кэш промисов `directories` со сбросом при ошибке, path-traversal guard (`part === "." || part === ".."`), сборка `files`-провайдера (`currentRevision`, `snapshots`, `compare`, `refresh`, `assetUrl`, `scopeAssetUrl`, `read`-диспетчер).
  - `GithubWorkspace.vue` (137 LOC) vs `GitlabWorkspace.vue` (168 LOC): одинаковый `useRemoteWorkspace`, 3 команды `ide.<host>.*` (`repository.refresh`, `repository.info`, `integration.open`), сборка `tabViews` и шаблон.
- **Реальные отличия (должны остаться в адаптерах):** у GitHub — резолв `snapshotAt(rev)` + обход tree SHA и `discussions`; у GitLab — чтение дерева/файлов напрямую по `commit+path`, `searchSnapshots` и writable MR review/approval (`gitlab-workspace/merge-requests.ts`).

### Целевой подход

Вынести в `workspace-api` и `integration-api`:

- `releaseProvider`, `pipelineProvider`, базовые `remoteGitTabs` и `createRemoteGitClient` (поверх `createBrowseReader`);
- `createRemoteGitWorkspaceProfile` (принимает хост-стратегию чтения дерева/файлов и опциональные расширения вроде `discussions` / `mergeRequests`);
- общий компонент `RemoteGitWorkspace.vue` и `RemoteRepositoryInfoLoader.vue`.

### План миграции

- [ ] Перенести `releaseProvider` и `pipelineProvider` в `packages/client/modules/workspace-api/providers.ts`.
- [ ] Вынести `createRemoteGitWorkspaceProfile`, базовые вкладки и клиент в `workspace-api` / `integration-api`.
- [ ] Вынести `RemoteGitWorkspace.vue` и `RemoteRepositoryInfoLoader.vue`; оставить в `github-workspace` и `gitlab-workspace` только специфику хостов.

---

## 8. Схемы, формы и межпакетное дублирование

### Текущее состояние и расхождения

1. **Валидация в `packages/core`:**
   - В `packages/core/package.json` уже подключён `zod`, но им пользуются только **3 из 50** модулей (`agent-task/contract.ts`, `canvas/index.ts`, `file-icons/contract.ts`), тогда как **25 из 50** пишут ручные нормализаторы и type-guards (`agent-router/normalize.ts`, `agent-preset/index.ts`, 12 файлов `plugins/*.ts`, `agent-bot/*.ts`, `decisions/index.ts`, `project/scenarios.ts`, `widget-catalog/index.ts`).
   - Одни и те же регулярки и гарды дублируются:
     - ID блока Canvas (`/^[a-zA-Z0-9_-]{1,80}$/`): `core/modules/canvas/index.ts` и `core/modules/agent-preset/index.ts` (`CANVAS_BLOCK_ID`).
     - Ключ данных Canvas + защита от prototype pollution: `core/modules/canvas/index.ts` и `client/modules/canvas/scope.ts`.
     - ID workflow (`/^[a-z0-9][a-z0-9._/-]{0,119}$/`): `workflow-api/modules/api/index.ts` (`WORKFLOW_ID_PATTERN`) и `core/modules/agent-preset/index.ts` (`WORKFLOW_TARGET_ID`).
2. **3 параллельные модели форм и UI-блоков:**
   - Canvas (`packages/core/modules/canvas/index.ts` — Zod `field` на 11 типов и блоки `stat`, `steps`, `bars`, `group`, `view`, `agent`, `workflow`, `markdown`, `text`, `heading`).
   - Workflow launch/input schema (`packages/workflow-api/modules/api/launch-form.ts` — `WorkflowLaunchField` + `packages/core/modules/workflows/input-schema.ts` — JSON Schema с `x-projector-control`/`x-projector-options`, а также отдельная ослабленная `WorkflowCanvasDocument` в `workflow-api/modules/api/canvas.ts`).
   - Chat/Project Widgets (`packages/core/modules/widget-catalog/index.ts` + 23 подмодуля `core/modules/agent-widgets/*` с пересекающимися концепциями `Bars`, `Stat`, `Steps`, `Form`, `Slider`, `Checks`).
   - На стыке `widget-runtime` и `plugin-runtime`: `widget-runtime/api.ts` отдельно пересчитывает `projectPluginId`, `pluginHttpUrl`, `pluginCommandPrefix` и `deviceBase`; `plugin-runtime/catalog.ts` дублирует `/api/plugins` fetch из `plugins/client.ts` и `project-plugins/api.ts`; два разных проектных загрузчика с trust/refresh (`widget-runtime/project.ts` vs `plugin-runtime/runtime.ts`).
3. **Межпакетное дублирование (`cli`, `hub`, `native`, `server`, `core`):**
   - `isPidAlive(pid)` и чтение/валидация `instance.json` продублированы в `packages/cli/modules/server/index.ts:29,62-79` и `packages/server/modules/instance/instance.ts:13,33-45` (а также `process.kill(pid, 0)` инлайнится в `core/modules/os/os.ts:135` и `windows/processes.ts:156`).
   - Два параллельных HTTP-клиента локального API лаунчера: `packages/cli/modules/api/index.ts` (`createApi`) и `packages/core/modules/launcher/launcher.ts` (`createLauncherClient`).
   - 4 отдельных реализации `/api/health`-поллинга: `cli/modules/api/index.ts`, `client/modules/network/client.ts`, `client/modules/pwa/model.ts`, `client/modules/ide/reload.ts`.
   - Обход `app-paths` / `os`: `cli/app/launch.ts:49` руками строит `join(os.dataHome(), "projector")` вместо `dataDir()`; `cli/modules/server/index.ts:109` руками строит `launch.lock` вместо `launchLockPath()`; `hub/modules/access/store.ts:12-16` руками читает `XDG_DATA_HOME` вместо `os.dataHome()`.
   - Параллельная in-memory cookie/session-авторизация и трекинг соединений в `packages/hub/modules/access/access.ts` и `packages/server/modules/access/session.ts` + `connections.ts`.

### Целевой подход

1. **Вынести общие примитивы идентификаторов и валидации** в `packages/core` (без дублирования регулярок между `canvas`, `agent-preset`, `client/canvas`, `workflow-api`); новые и рефакторимые контракты в `core` описывать на Zod.
2. **Синхронизировать модели форм** (единый словарь типов полей и валидации между Canvas, Workflow launch form и Widgets; зафиксировать контракт `workflow-api` ↔ `core/canvas` тестом паритета).
3. **Убрать межпакетные дубли:**
   - перенести `isPidAlive` в `core/modules/os` и `readLiveInstance` в `core/modules/app-paths` (или новый Node-only модуль `core/modules/instance`);
   - использовать `dataDir()` / `launchLockPath()` / `os.dataHome()` в `cli` и `hub`;
   - объединить базовый HTTP-клиент лаунчера (`cli` поверх `core/modules/launcher`) и общие cookie/session-утилиты (`core/modules/node-http`) между `server` и `hub`.

### План миграции

- [ ] Перенести `isPidAlive` в `core/modules/os`, `readLiveInstance` в `core`, заменить ручные пути в `cli` и `hub` на `app-paths`/`os`.
- [ ] Убрать дублирование регулярок (`canvas`, `agent-preset`, `client/canvas/scope.ts`) и добавить тест паритета `workflow-api/canvas.ts` ↔ `core/modules/canvas`.
- [ ] Вынести общие хелперы `pluginUrl`/`pluginCommandPrefix` и каталог `/api/plugins`, чтобы убрать дублирование между `widget-runtime`, `plugin-runtime`, `plugins` и `project-plugins`.
- [ ] Вынести общий `Set-Cookie` / session-helper в `core/modules/node-http` для `server` и `hub`.
- [ ] Поэтапно переводить ручные нормализаторы `core/modules/*` на Zod при касании соответствующих доменов.

---

## Защита от регрессий (после миграции каждого направления)

Чтобы частные решения не появлялись снова, каждое закрытое направление стоит закреплять автоматической проверкой (по аналогии с уже работающими правилами в `feod.config.mjs` и `scripts/lint/projector-plugin.mjs`):

- **HTTP на клиенте:** правило запрета сырого `fetch(` в `packages/client/modules/` (с явным allowlist для стриминга).
- **Атомарная запись:** правило запрета `rename` / `renameSync` в `packages/server/modules/` вне `atomic-files` (и `workspace` файловых операций пользователя).
- **Серверные маршруты:** проверка отсутствия ручного `Cache-Control: no-store` / `accessAllowed` в роутах после перехода на `defineRoute`.
- **Полный gate:** после каждого этапа прогонять `vp run check` (включая FEOD `architecture`, `tsc`, тесты и `build`), а при затрагивании UI/WS/терминалов — проверять реальное взаимодействие в браузере.
