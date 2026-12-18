---
name: plugins
description: Создание локальных и проектных плагинов Projector: манифест, браузерный UI (панели, вкладки, оверлеи, чат, языки, темы), серверный код (агенты, HTTP, балансы), жизненный цикл, настройки и доверие.
---

# Создание плагинов Projector

Используй этот навык, когда нужно создать, доработать или отладить локальный или проектный плагин Projector. Не путай панели и вкладки плагинов с виджетами ответа агента: для виджетов ответа есть навык `widgets`.

Перед разработкой сверяйся с первоисточниками контракта:

- [docs/plugins.md](docs/plugins.md) — полное описание манифеста, доверия, маршрутов и ограничений.
- `packages/plugin-api/modules/api/index.ts` — актуальные TypeScript-типы браузерного API (`PluginApi`).
- `packages/server/modules/plugin-api/index.ts` — типы серверного API.
- Эталонные примеры: `plugins/example-ui` (браузерный UI + язык), `plugins/cursor` (ACP-агент), `plugins/claude-code` (SDK-агент + `mountUsage`).

## 1. Глобальный или проектный плагин

- **Глобальный плагин** ставится в `$XDG_DATA_HOME/projector/plugins` (из папки, npm или Git через **Настройки → Плагины** или `POST /api/plugins`). Поддерживает темы, языки, панели, вкладки, оверлеи, команды, агентов, балансы и HTTP-маршруты.
- **Проектный плагин** лежит в `.projector/plugins/<папка>/package.json` внутри репозитория и действует только в этом проекте.
  - Отличия проектного плагина: нет установки из npm/Git и автоустановки `node_modules` (зависимости и `dist` должны быть собраны заранее), не публикует глобальные темы и денежные балансы провайдеров.
  - При подтверждении доверия копируется в `plugins/projects/<project-key>/<package-key>/<hash>/` и исполняется оттуда, чтобы правки в рабочем дереве не меняли уже доверенный код.

## 2. Как устроен контракт `plugin-api`

У плагина нет глобального объекта Projector и runtime-зависимости от исходников хоста:

1. **Во время разработки:** плагин ставит `@ai-projector/plugin-api` как `devDependency` и импортирует типы через `import type` (в итоговый bundle они не попадают; для серверного кода аналогичные типы лежат в `packages/server/modules/plugin-api/index.ts`).
2. **На стороне хоста:** сам Projector реализует этот интерфейс (в браузере — `createApi` в `packages/client/modules/plugin-runtime/api.ts`, соответствие контракту проверяется TypeScript при сборке хоста).
3. **В рантайме:** хост читает `projector.contributes` из `package.json`, загружает `dist/browser.js` через `import()`, сверяет `apiVersion === 1` и передаёт собранный объект `api` аргументом в `activate(api)` (на сервере — в `createPlugin(api)` / `createAgents(api)`).
4. **Проверка возможностей хоста:** чтобы безопасно использовать фичи, добавленные поверх `apiVersion: 1`, плагин вызывает `api.has(feature)` (`"settings"`, `"storage"`, `"http"`, `"chat.hooks"`, `"chat.data-attrs"`, `"overlays.shell"`, `"notify"`).

## 3. Базовый пример плагина

### Манифест `package.json`

```json
{
  "name": "@example/hello-panel",
  "version": "1.0.0",
  "type": "module",
  "keywords": ["projector-plugin"],
  "devDependencies": {
    "@ai-projector/plugin-api": "^0.16.0"
  },
  "projector": {
    "apiVersion": 1,
    "browser": "dist/browser.js",
    "contributes": {
      "panels": [{ "id": "main", "title": "Hello Panel", "placement": "sidebar" }],
      "tabs": [{ "id": "details", "title": "Hello Details" }]
    }
  }
}
```

### Браузерный entry `src/browser.ts` (собирается в `dist/browser.js`)

```ts
import type { Plugin, PluginApi, PluginViewContext } from "@ai-projector/plugin-api";

function mountPanel(container: HTMLElement, context: PluginViewContext): () => void {
  const box = container.ownerDocument.createElement("div");
  box.textContent = `Проект: ${context.projectId}`;

  const btn = container.ownerDocument.createElement("button");
  btn.textContent = "Открыть вкладку";
  btn.onclick = () => context.workspace.openTab("details", { from: "panel" });

  container.replaceChildren(box, btn);
  return () => container.replaceChildren();
}

function mountTab(container: HTMLElement, context: PluginViewContext): () => void {
  container.textContent = `Параметры: ${JSON.stringify(context.params)}`;
  return () => container.replaceChildren();
}

const plugin: Plugin = {
  apiVersion: 1,
  activate(api: PluginApi) {
    api.panels.register({ id: "main", mount: mountPanel });
    api.tabs.register({ id: "details", mount: mountTab });
    api.commands.register({
      id: api.commands.prefix + "ping",
      title: "Hello Ping",
      description: "Тестовая команда плагина.",
      run: () => (api.has("storage") ? api.storage.keys() : []),
    });
    api.onDispose(() => {
      // Очистка подписок/таймеров уровня активации
    });
  },
};

export default plugin;
```

### Минимальный серверный entry `dist/server.cjs` (если нужен `projector.server`)

```js
exports.createPlugin = (api) => {
  api.http.register({
    id: "status", // должно быть объявлено в projector.contributes.http
    handle: (ctx) => ctx.json(200, { ok: true }),
  });
  return { agents: [], balances: [] };
};
```

## 4. Правила манифеста `package.json`

В корне пакета обязателен `package.json` со строгой схемой (неизвестные поля внутри `projector` отклоняются):

- `name` — npm-имя в нижнем регистре (`my-plugin` или `@scope/my-plugin`);
- `version` — semver (`x.y.z`);
- `keywords: ["projector-plugin"]` — если пакет публикуется в npm и должен искаться в каталоге;
- `projector.apiVersion: 1`;
- `projector.contributes` — хотя бы один непустой раздел: `themes`, `agents`, `balances`, `usage`, `http`, `languages`, `panels`, `tabs`, `settings`;
- `projector.browser` — путь к собранному ESM-модулю в подкаталоге артефактов (например, `"dist/browser.js"`, не в корне пакета);
- `projector.server` — путь к собранному CJS-модулю (допустим только вместе с `agents`, `balances`, `usage` или `http`);
- `projector.build` — команда пересборки (например, `"vp build"`), запускается только по явному действию пользователя.

В `dependencies`, `optionalDependencies` и `devDependencies` запрещены `workspace:`, `catalog:`, `file:`, `link:` и `portal:`. Типы из `@ai-projector/plugin-api` импортируй через `import type`, чтобы не тянуть в bundle внутренний код хоста.

## 5. Жизненный цикл и доверие

1. **Обнаружение и доверие:**
   - Пакет только с `themes` включается сразу.
   - Пакет с `browser`, `server` или `agents` после установки выключен: сначала пользователь подтверждает доверие к точному хешу содержимого (для глобального `server` при этом ставятся `dependencies` без скриптов, и `node_modules` тоже входит в хеш).
   - Изменение любого файла на диске снимает доверие, выгружает код/агентов и создаёт уведомление в центре работ («Работы» → «Доверие»).
2. **Браузерный lifecycle (`projector.browser`):**
   - Экспортирует `default` (или `plugin`) с `{ apiVersion: 1, activate(api) { ... } }` (типизируй как `const plugin: Plugin = ...` через `import type`, либо используй хелпер `definePlugin`).
   - `activate(api)` может быть `async` и возвращать `Disposable` или функцию очистки `() => void`.
   - **Обязательное правило:** все регистрации делай внутри `activate(api)`, а не на верхнем уровне модуля (браузер кеширует ESM-модуль, и повторное включение создаст новый scope активации).
   - Используй `api.onDispose(cleanup)` и `api.signal` (`AbortSignal`): они срабатывают при выключении, удалении, смене хеша, уходе со страницы и HMR. Если `activate` падает посередине, уже созданные вклады откатываются автоматически.
3. **Серверный lifecycle (`projector.server`):**
   - Экспортирует `createPlugin(api)` (или `createAgents(api)`). Код выполняется **в процессе сервера без песочницы**.
   - При выключении или удалении сервер блокирует новые запуски агентов, прерывает активные hosted-ходы (`AgentRunOptions.abort`) и снимает HTTP-маршруты.

## 6. Возможности браузерного API (`PluginApi`)

Хост не расшаривает Vue или CodeMirror: UI монтируется в обычный `HTMLElement`, а фреймворк (или чистый DOM) плагин выбирает и бандлит сам.

- **Панели (`contributes.panels` + `api.panels.register`):**
  - В манифесте: `{ "id", "title", "description?", "placement": "sidebar" | "aside" }` (`sidebar` — левая боковая панель, `aside` — нижняя служебная группа той же полосы).
  - `mount(container, context)` возвращает `DisposableLike` (может быть `async`). Скрытие панели **не размонтирует** её и сохраняет состояние; закрытие, выключение плагина или смена хеша вызывают disposer и прерывают `context.signal`.
- **Вкладки (`contributes.tabs` + `api.tabs.register`):**
  - В манифесте: `{ "id", "title", "description?" }`. Добавляются в `TabRegistry` / `TabViews`; перенос между dock-блоками сохраняет state.
  - Для каждой панели и вкладки workspace автоматически регистрирует команду `ide.*`, доступную и пользователю, и агенту.
- **Контекст `PluginViewContext` (передаётся в `mount` панелей и вкладок):**
  - `projectId`, `device`, `signal` (`AbortSignal`), `params`;
  - `assetUrl(relative)` — URL файла относительно папки `dist/` с учётом текущего хеша и устройства (на Hub работает через `/api/devices/<id>/...`);
  - `commands.run(id, args?)` — вызов `ide.*` команд в scope workspace;
  - `workspace.openFile(path, { line?, column? })` и `workspace.openTab(id, params?)`.
- **Оверлеи (`api.overlays.register`):** глобальный слой `shell.overlay` для плавающего UI поверх окна (тултипы, HUD, маскоты).
- **Хуки чата (`api.chat`):** `onMessageMount`, `onMessageUpdate`, `onMessageUnmount`, `getMessages` — отдают `ChatMessageSnapshot` (`turnId`, `role`, `at`, `text`, `streaming`, `projectId`, `element`), заменяя `MutationObserver`.
- **Команды (`api.commands.register`):** ID обязан начинаться с `api.commands.prefix` (`ide.plugin.command.<package-key>.`); обязательны `title` и `description`.
- **Языки (`contributes.languages` + `api.languages.register`):** декларативные regex-правила (`{ pattern, token?, caseInsensitive? }`) для построчного `StreamLanguage`, который компилирует сам хост. Произвольные CodeMirror extensions не передаются.
- **Темы и их настройки (`contributes.themes` + `api.themeSettings.register`):** плоский JSON токенов в `themes/*.json` (обязательный набор ключей из `docs/plugins.md`) и опциональный кастомный виджет настроек темы.
- **Агенты в UI (`api.agents.register`):** `plan` (разбор вызовов инструментов в список задач), `mountUsage` (индикатор лимитов со сводкой `publishSummary`), `toolLabel`.
- **Связка с проектными виджетами (`.projector/widgets.json`):** в `script` доверенного проектного виджета доступны `api` и `useWidgetApi()`, через которые можно без отправки сообщений в чат вызывать `api.plugins.runCommand(packageName, command, args)` (зарегистрированное через `api.commands.register`) и получать device-aware URL маршрутов плагина через `api.plugins.httpUrl(packageName, path)`.
- **Настройки и хранилище (`contributes.settings` + `api.settings`, `api.storage`):**
  - `api.settings` (`get`, `getAll`, `set`, `hasSecret`) работает с декларативными настройками; поля с типом `secret` хранятся в vault хоста и не возвращаются в браузер.
  - `api.storage` (`get`, `set`, `delete`, `keys`) — key-value JSON-хранилище на диске с квотой 1 МБ на пакет (не для секретов).
- **Уведомления**. Если `api.has("notify")`, можно вызвать `api.notify("Сохранено")` или `api.notify("Сбой", "error")`.
- **Проверка возможностей (`api.has(feature)`):** проверяет поддержку `"settings"`, `"storage"`, `"http"`, `"chat.hooks"`, `"chat.data-attrs"`, `"overlays.shell"`, `"notify"` перед использованием в `apiVersion: 1`.

## 7. Возможности серверного кода (`projector.server`)

- **Корень проекта на сервере (`api.projectRoot`, `api.projectId`, `api.host.projectRoot`):**
  - Для проектного плагина `api.projectId` и `api.projectRoot` сразу содержат id и `realpath` корня проекта (использовать вместо `__dirname`/`process.cwd()`, так как код исполняется из кеша).
  - Для глобального плагина оба поля равны `undefined`; путь по известному `projectId` можно получить на сервере через `await api.host.projectRoot(projectId)`.
- **Агенты (`contributes.agents`):** декларативные ACP-агенты работают и без `projector.server`; доверенный `server` нужен для кастомного диалекта (`api.createAcpBackend` + `api.acp`) или SDK-агентов (`api.host.runHosted`), а также для `backend.usage` и `backend.usageLog`.
- **Балансы провайдеров (`contributes.balances` + `api.providers.registerBalance`):** читатель денежного баланса (только глобальные плагины).
- **HTTP-маршруты (`contributes.http` + `api.http.register`):** публикуются под `/api/plugins/<package-key>/<path>` (или `/api/projects/<project-key>/plugins/<package-key>/<path>` для проектных). Поддерживают шаблоны `rou3`, режимы доступа `projector` (требует `Origin`) и `local` (для локальных webhook), `readJson` / `readBody` / потоковый `req`, `signal` и SSE. Пути `storage` и `readme` зарезервированы. Из браузера URL строится через `api.httpUrl(path)`.
- **Зависимости:** `api.require(specifier)` грузит пакеты из собственного `node_modules` плагина.

## 8. Чек-лист перед завершением работы над плагином

1. Проверь, что все вклады в `activate` / `createPlugin` совпадают с `projector.contributes` в `package.json` (незарегистрированный объявленный HTTP-маршрут переводит пакет в `error`).
2. Проверь очистку ресурсов: каждый таймер, слушатель DOM и подписка должны сниматься через `api.onDispose` / `context.signal` / возвращаемый disposer.
3. Собери артефакты (например, `vp run build:plugin:example-ui` для встроенного примера) и убедись, что entry лежит в подкаталоге (`dist/...`), а не в корне.
4. Не забудь про доверие: при изменении файлов в уже установленном/проектном плагине потребуется повторно подтвердить доверие в интерфейсе или через API.
