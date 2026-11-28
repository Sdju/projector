# Концепт плагинов Projector: что осталось

Рабочий документ: только незакрытые пункты общего концепта. Актуальное устройство, вклады (`themes`, `agents`, `balances`, `http`, `languages`, `panels`, `tabs`), `api.storage`, доверие и установка из npm/Git описаны в [plugins.md](../../plugins.md).

## Что осталось за пределами реализованного

1. **Тема редактора.** Держать в паре со схемой интерфейса после стабилизации `--syntax-*` или общего открытого реестра; не смешивать с закрытым списком `editorThemes`.
2. **Расширение `PluginContext` в browser runtime.** Декларативная схема настроек и уведомления (подробности настроек — [plugin-storage-settings.md](../plugin-storage-settings.md), UI-оверлеи и хуки чата — [plugin-ui-overlay.md](../plugin-ui-overlay.md)).
3. **Поставка и обновления.** Публикация `@ai-projector/plugin-api`, обновления с откатом, кэш хеша, подписи и отзыв — [plugin-distribution-trust.md](../plugin-distribution-trust.md).
4. **Изолированный runtime.** Отдельный процесс с версионированным RPC для серверного кода и HTTP-маршрутов: изоляция сбоев и последующая модель прав/sandbox — [plugin-agents.md](../plugin-agents.md) и [plugin-server-routes.md](../plugin-server-routes.md).

## Ограничения и мокапы

Вне рамок: произвольный CSS, Node API без изоляции, зависимости между плагинами, аккаунты, отзывы, покупки, визуальный редактор тем и тихие автообновления.

Исторические статические мокапы каталога: [каталог](01-catalog.png), [Gruvbox Material](02-gruvbox.png), [установленные](03-installed.png), [index.html](index.html).
