# Поставка и доверие плагинов: что осталось

Рабочий документ: только незакрытые пункты. Текущие контракты, установка из npm/Git, каталог и превью описаны в [plugins.md](../plugins.md), поставка продукта — в [distribution.md](../distribution.md), связанные планы — [delivery.md](delivery.md), [npm-release.md](npm-release.md).

Установка из npm и Git (`install-source`, опциональная сборка `build: true`), хранение `origin` (`spec`/`integrity` или `url`/`ref`/`path`/`commit`), защита архива и клона (лимиты, запрет симлинков/traversal/hooks/redirects), каталог GitHub (`Sdju/projector/plugins`) + npm Search API и быстрое превью README/возможностей через GitHub API уже реализованы. Ниже — только то, что осталось.

> **Реализовано в этом этапе:** транзакционное обновление `updatePlugin` (`POST /api/plugins` `action: "update"`) с откатом при сбое, очисткой старых версий (`pruneOldManagedVersions`) и переносом доверия без роста прав (`pluginAccessCapabilities` / `accessEscalated`); статический `plugins/catalog.json` (`loadStaticCatalog`, `PROJECTOR_PLUGIN_CATALOG_URL`), опциональный `GITHUB_TOKEN` и `blocked`-список (kill-list), принудительно отключающий отозванные версии.

## Что осталось

1. **Первый выпуск SDK и публикация официальных плагинов в npm.**
   - `@ai-projector/plugin-api` подготовлен к публикации (`packages/plugin-api/scripts/build.mjs`, `publishConfig.exports` на `dist/index.js` + `dist/index.d.ts`, `verify.mjs` и `.github/workflows/publish.yml`); остался первый ручной `pnpm -C packages/plugin-api publish --access public` и настройка OIDC trusted publisher (см. [distribution.md](../distribution.md#первый-выпуск)).
   - Официальные плагины в `plugins/*` переведены на единый scope `@ai-projector/*` (`claude-code-agent`, `cursor-agent`, `example-ui`), но пока остаются `private: true` до решения о публикации их в npm.
   - В `packages/ide/package.json` папки `plugins/` нет; пользователь npm-пакета IDE ставит официальные плагины через каталог (со сборкой из GitHub), либо после их публикации — готовыми из npm.

2. **Обновление версий, очистка и откат.**
   - Нет действия «Обновить» и проверки доступных обновлений (ни вручную по кнопке, ни для каталога).
   - Установка новой версии перезаписывает запись в `plugins.json`, сбрасывает `trustedHash`, оставляет старую версию на диске в `plugins/packages/<name>/<old-version>` и не поддерживает откат при сбое новой версии.

3. **Превью каталога: относительные изображения в README.**
   - На экране превью (`PluginSourcePreview.vue`) рендерится сырой `MarkdownView` без переписывания относительных URL картинок (в отличие от установленного пакета с `/api/plugins/<key>/readme/...`).

4. **Воспроизводимость зависимостей плагина (`deps.ts`).**
   - `ensurePluginDependencies` запускает `npm install --omit=dev --ignore-scripts --no-bin-links --package-lock=false` без lock-файла и без проверки integrity; диапазоны версий «плывут», а в доверенный хеш попадает конкретный результат установки. Нужна фиксация результата и явная политика `--registry`.

5. **Статический `catalog.json`, `blocked`-список и перенос доверия.**
   - GitHub-каталог ходит в неаутентифицированный GitHub Contents API (кэшируется на 5 минут, но при лимите 60 req/hr на IP возможны отказы); нужен статический `catalog.json` (или опциональный `GITHUB_TOKEN`).
   - Нужен простой `blocked`-список (kill-list) для принудительного `disable` скомпрометированных версий, а при желании — подпись пакетов/каталога (npm OIDC provenance или отдельный ключ вроде minisign).
   - При обновлении плагина без расширения вкладов/прав имеет смысл переносить одобрение (_trust once per access level_), не заставляя пользователя заново подтверждать каждый патч.

6. **Приватные реестры и политика доверия для theme-only пакетов.**
   - Приватные npm-реестры и Git-репозитории работают только через локальный `.npmrc` / SSH / Git credentials; отдельного UI и хранения токенов в vault нет.
   - Theme-only пакеты из сети по-прежнему включаются сразу без подтверждения доверия.

## Проектные плагины (`.projector/plugins`)

Проектные плагины живут в отдельной подсистеме (`packages/server/modules/project-plugins`, `packages/client/modules/project-plugins`) с изоляцией ID (`project:<projectKey>:<packageName>`), отдельными маршрутами `/api/projects/<projectKey>/plugins/<packageKey>/` и материализацией доверенных копий в кэш `plugins/projects/<rootKey>/<packageKey>/<hash>/` (с установкой серверных `dependencies` и очисткой устаревших `<hash>`-каталогов при смене хеша или снятии доверия). Оставшиеся недоработки:

1. **Очистка `api.storage` удалённых проектных плагинов и проектов.** `plugins/data/<key>/state.json` для удалённых проектов/плагинов пока не чистится.
2. **Нет сборки (`rebuild`) и установки в проект из каталога/npm/Git.** Для `projectId` действия `install`, `install-source` и `rebuild` отклоняются — исходники с `projector.build` в `.projector/plugins` приходится собирать вручную.
3. **Урезанная карточка в `ProjectPlugins.vue`.** Не отображаются `README.md` (хотя `/api/plugins/<key>/readme` уже поддерживает проектные ID), подробные вклады (`PluginFeatures`: команды агента, URL маршрутов, зависимости) и доверенный хеш.

## Открытые вопросы

1. Кто подписывает пакеты и каталог: достаточно npm provenance (OIDC) или нужен собственный ключ/minisign?
2. Нужен ли отдельный статический `catalog.json` вместо чтения `Sdju/projector/plugins` через GitHub API?
3. Политика обновлений: только ручная проверка и обновление по кнопке с повторным доверием, или автообновление для theme-only пакетов?
4. Требовать ли подтверждение доверия для theme-only пакетов, установленных из сети?
5. Как отзывать скомпрометированную версию: удаление из каталога, принудительный `disable` по списку `blocked` или оба варианта?
6. Нужны ли приватные реестры в UI (с хранением токенов в `integration-store`), или достаточно `.npmrc` и Git credentials?
