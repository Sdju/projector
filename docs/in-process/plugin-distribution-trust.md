# Поставка и доверие плагинов: что осталось

Рабочий документ: только незакрытые пункты. Текущие контракты, установка из npm/Git, транзакционные обновления, статический `catalog.json`, `blocked`-список и превью описаны в [plugins.md](../plugins.md), поставка продукта — в [distribution.md](../distribution.md), связанные планы — [delivery.md](delivery.md), [npm-release.md](npm-release.md).

## Что осталось

1. **Первый выпуск SDK и публикация официальных плагинов в npm.**
   - `@ai-projector/plugin-api` подготовлен к публикации (`packages/plugin-api/scripts/build.mjs`, `publishConfig.exports`, `verify.mjs`, `.github/workflows/publish.yml`); остался первый ручной `pnpm -C packages/plugin-api publish --access public` и настройка OIDC trusted publisher (см. [distribution.md](../distribution.md#первый-выпуск)).
   - Официальные плагины в `plugins/*` переведены на scope `@ai-projector/*` (`claude-code-agent`, `cursor-agent`, `example-ui`), но остаются `private: true` до решения о публикации в npm.
   - В `packages/ide/package.json` папки `plugins/` нет; пользователь npm-пакета IDE ставит официальные плагины из каталога со сборкой из GitHub, либо после публикации — готовыми из npm.

2. **Превью каталога: относительные изображения в README.**
   - В `PluginSourcePreview.vue` рендерится сырой `MarkdownView` без переписывания относительных URL картинок (в отличие от установленного пакета с `/api/plugins/<key>/readme/...`).

3. **Воспроизводимость зависимостей плагина (`deps.ts`).**
   - `ensurePluginDependencies` запускает `npm install --omit=dev --ignore-scripts --no-bin-links --package-lock=false` без lock-файла и без проверки integrity; диапазоны версий «плывут», а в доверенный хеш попадает конкретный результат установки. Нужна фиксация результата и явная политика `--registry`.

4. **Приватные реестры и политика доверия для theme-only пакетов.**
   - Приватные npm-реестры и Git-репозитории работают только через локальный `.npmrc` / SSH / Git credentials; отдельного UI и хранения токенов в vault нет.
   - Theme-only пакеты из сети включаются без подтверждения доверия.

5. **Каталог остаётся хостом.** Плагин-маркетплейс (установка через CLI, правка профиля, рестарт
   процесса — как `dsh-plugin-hub-ru`) не предусматривать: конфликтует с хешем доверия и
   `plugins.json`. Обновления пакетов — пункты 1–2 этого файла, не вклад третьего пакета.

## Проектные плагины (`.projector/plugins`)

1. **Очистка `api.storage` удалённых проектных плагинов и проектов.** `plugins/data/<key>/state.json` для удалённых проектов/плагинов пока не чистится.
2. **Нет сборки (`rebuild`) и установки в проект из каталога/npm/Git.** Для `projectId` действия `install`, `install-source` и `rebuild` отклоняются — исходники с `projector.build` в `.projector/plugins` приходится собирать вручную.
3. **Урезанная карточка в `ProjectPlugins.vue`.** Не отображаются `README.md` (хотя `/api/plugins/<key>/readme` уже поддерживает проектные ID), подробные вклады (`PluginFeatures`: команды агента, URL маршрутов, зависимости) и доверенный хеш.

## Открытые вопросы

1. Кто подписывает пакеты и каталог: достаточно npm provenance (OIDC) или нужен собственный ключ/minisign?
2. Политика обновлений: только ручная проверка и обновление по кнопке, или автообновление для theme-only пакетов?
3. Требовать ли подтверждение доверия для theme-only пакетов, установленных из сети?
4. Нужны ли приватные реестры в UI (с хранением токенов в `integration-store`), или достаточно `.npmrc` и Git credentials?
