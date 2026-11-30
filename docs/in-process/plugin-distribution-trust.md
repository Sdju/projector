# Поставка и доверие плагинов: что осталось

Рабочий документ: только незакрытые пункты. Текущие контракты, установка из npm/Git, каталог и превью описаны в [plugins.md](../plugins.md), поставка продукта — в [distribution.md](../distribution.md), связанные планы — [delivery.md](delivery.md), [npm-release.md](npm-release.md).

Установка из npm и Git (`install-source`, опциональная сборка `build: true`), хранение `origin` (`spec`/`integrity` или `url`/`ref`/`path`/`commit`), защита архива и клона (лимиты, запрет симлинков/traversal/hooks/redirects), каталог GitHub (`Sdju/projector/plugins`) + npm Search API и быстрое превью README/возможностей через GitHub API уже реализованы. Ниже — только то, что осталось.

## Что осталось

1. **Первый выпуск SDK и публикация официальных плагинов в npm.**
   - `@ai-projector/plugin-api` подготовлен к публикации (`packages/plugin-api/scripts/build.mjs`, `publishConfig.exports` на `dist/index.js` + `dist/index.d.ts`, `verify.mjs` и `.github/workflows/publish.yml`); остался первый ручной `pnpm -C packages/plugin-api publish --access public` и настройка OIDC trusted publisher (см. [distribution.md](../distribution.md#первый-выпуск)).
   - Официальные плагины в `plugins/*` переведены на единый scope `@ai-projector/*` (`claude-code-agent`, `cursor-agent`, `example-ui`), но пока остаются `private: true` до решения о публикации их в npm.
   - В `packages/ide/package.json` папки `plugins/` нет; пользователь npm-пакета IDE ставит официальные плагины через каталог (со сборкой из GitHub), либо после их публикации — готовыми из npm.

2. **Обновление версий, очистка и откат.**
   - Нет действия «Обновить» и проверки доступных обновлений (ни вручную по кнопке, ни для каталога).
   - Установка новой версии перезаписывает запись в `plugins.json`, сбрасывает `trustedHash`, оставляет старую версию на диске в `plugins/packages/<name>/<old-version>` и не поддерживает откат при сбое новой версии.

3. **Производительность `hashPackage`.**
   - SHA-256 пересчитывается по всему дереву пакета (включая `node_modules`) на каждый `GET /api/plugins` и каждое событие watcher'а (`watch.ts`). Нужен кэш по `(path, mtime, size)` или пересчёт только при фактическом изменении файлов.

4. **Превью каталога: относительные изображения в README.**
   - На экране превью (`PluginSourcePreview.vue`) рендерится сырой `MarkdownView` без переписывания относительных URL картинок (в отличие от установленного пакета с `/api/plugins/<key>/readme/...`).

5. **Воспроизводимость зависимостей плагина (`deps.ts`).**
   - `ensurePluginDependencies` запускает `npm install --omit=dev --ignore-scripts --no-bin-links --package-lock=false` без lock-файла и без проверки integrity; диапазоны версий «плывут», а в доверенный хеш попадает конкретный результат установки. Нужна фиксация результата и явная политика `--registry`.

6. **Curated-каталог, подписи и отзыв версий.**
   - Сейчас нет подписи пакетов/каталога (npm OIDC provenance или отдельный ключ вроде minisign) и нет списка отзыва скомпрометированных версий (`blocked` с принудительным `disable`).
   - GitHub-каталог ходит в неаутентифицированный GitHub Contents API (кэшируется на 5 минут, но при лимите 60 req/hr на IP возможны отказы); при росте числа плагинов нужен статический `catalog.json` или опциональный `GITHUB_TOKEN`.

7. **Приватные реестры и политика доверия для theme-only пакетов.**
   - Приватные npm-реестры и Git-репозитории работают только через локальный `.npmrc` / SSH / Git credentials; отдельного UI и хранения токенов в vault нет.
   - Theme-only пакеты из сети по-прежнему включаются сразу без подтверждения доверия.

## Проектные плагины (`.projector/plugins`)

Проектные плагины живут в отдельной подсистеме (`packages/server/modules/project-plugins`, `packages/client/modules/project-plugins`) с изоляцией ID (`project:<projectKey>:<packageName>`), отдельными маршрутами `/api/projects/<projectKey>/plugins/<packageKey>/` и материализацией доверенных копий в кэш `plugins/projects/<rootKey>/<packageKey>/<hash>/`. Оставшиеся недоработки:

1. **Серверные зависимости не устанавливаются.** `setProjectPluginTrust` и `materializeProjectPlugin` не вызывают `ensurePluginDependencies` (в отличие от пользовательского `trustPlugin`), при этом `copyPackage` пропускает `node_modules` с симлинками — проектный `projector.server`-плагин с внешними `dependencies` не может разрешить их через `api.require`.
2. **Кэш и `api.storage` не очищаются.** После каждой правки в `.projector/plugins` и повторного доверия в `plugins/projects/` остаётся старый каталог `<hash>`; кэш и `plugins/data/<key>/state.json` удалённых плагинов и проектов нигде не чистятся.
3. **Нет сборки (`rebuild`) и установки в проект из каталога/npm/Git.** Для `projectId` действия `install`, `install-source` и `rebuild` отклоняются — исходники с `projector.build` в `.projector/plugins` приходится собирать вручную.
4. **Урезанная карточка в `ProjectPlugins.vue`.** Не отображаются `README.md` (хотя `/api/plugins/<key>/readme` уже поддерживает проектные ID), подробные вклады (`PluginFeatures`: команды агента, URL маршрутов, зависимости) и доверенный хеш.
5. **Пересчёт `hashPackage` на каждый скан.** `scanProjectPlugins` пересчитывает SHA-256 по всем файлам каждого проектного пакета на каждый `GET /api/plugins?projectId=...` и `auditProjectTrust`.

## Открытые вопросы

1. Кто подписывает пакеты и каталог: достаточно npm provenance (OIDC) или нужен собственный ключ/minisign?
2. Нужен ли отдельный статический `catalog.json` вместо чтения `Sdju/projector/plugins` через GitHub API?
3. Политика обновлений: только ручная проверка и обновление по кнопке с повторным доверием, или автообновление для theme-only пакетов?
4. Требовать ли подтверждение доверия для theme-only пакетов, установленных из сети?
5. Как отзывать скомпрометированную версию: удаление из каталога, принудительный `disable` по списку `blocked` или оба варианта?
6. Нужны ли приватные реестры в UI (с хранением токенов в `integration-store`), или достаточно `.npmrc` и Git credentials?
