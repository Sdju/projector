# Концепт плагинов Projector: что осталось

Рабочий документ: только незакрытые пункты общего концепта. Актуальное устройство, вклады (`themes`, `agents`, `balances`, `http`, `settings`, `languages`, `panels`, `tabs`), `api.storage`, `api.settings`, `api.agents.guards`, серверный `PluginScope`, доверие и установка из npm/Git описаны в [plugins.md](../../plugins.md).

Выбранный архитектурный курс: **in-process доверенные плагины на общих точках расширения (seams)** (эволюционно поверх FEOD, без DI-контейнера и без out-of-process песочницы), с точечными механизмами безопасности и каталога (монотонные `fail-closed` guard'ы, статический `catalog.json`, `blocked`-список и перенос доверия при обновлении без роста прав).

## Что осталось за пределами реализованного

1. **Тема редактора.** Держать в паре со схемой интерфейса после стабилизации `--syntax-*` или общего открытого реестра; не смешивать с закрытым списком `editorThemes`.
2. **Расширение `PluginContext` и UI-контракт чата.** Уведомления, `api.has(feature)`, стабильные `data-*`, подписка на сообщения и `shell.overlay` — [plugin-ui-overlay.md](../plugin-ui-overlay.md); опциональные изменяемые файлы плагина — [plugin-storage-settings.md](../plugin-storage-settings.md).
3. **Общие серверные seams.** `api.providers.registerUsageResolver` ([plugin-provider-usage.md](../plugin-provider-usage.md)), подключение `agent-guards` в hosted-ходы ([plugin-tool-guards.md](../plugin-tool-guards.md)), перенос встроенных агентов на плагин-контракт ([plugin-agents.md](../plugin-agents.md)).
4. **Поставка и обновления.** Публикация `@ai-projector/plugin-api`, транзакционные обновления с откатом, статический `catalog.json`, `blocked`-список и перенос доверия без роста прав — [plugin-distribution-trust.md](../plugin-distribution-trust.md).

## Ограничения и мокапы

Вне рамок: out-of-process песочница / изолированный RPC-runtime, `<webview>`-изоляция UI, DI-контейнер поверх FEOD, произвольный CSS, зависимости между плагинами, аккаунты, отзывы, покупки, визуальный редактор тем и тихие автообновления.

Исторические статические мокапы каталога: [каталог](01-catalog.png), [Gruvbox Material](02-gruvbox.png), [установленные](03-installed.png), [index.html](index.html).
