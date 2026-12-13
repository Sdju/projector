# @ai-projector/cursor-agent

Плагин Projector добавляет Grok Agent через ACP-совместимый режим `agent agent stdio`. Манифест
объявляет агента и SVG-иконку кнопки «+» (`icons/cursor.svg`), а `dist/server.cjs` — доверенный
серверный код: он собирает `AcpProgram` Grok с диалектом, расширениями (`ask_question`,
`create_plan`, `update_todos`, `task`, `generate_image`), нормализацией выбора модели,
`backend.plan.tools` для острова задач и клиентскими возможностями параметризованного пикера.

Идентификаторы пакета и бэкенда (`@ai-projector/cursor-agent`, `cursor`) сохранены для
совместимости с установленными плагинами, настройками и старыми чатами. В интерфейсе агент
называется Grok. Расширения `cursor/*` остаются частью протокола CLI.

`backend.usage` читает официальный `GetCurrentPeriodUsage` с токеном из `~/.grok/auth.json`
(`cursor::session.key` или прежний `accessToken`) и показывает оба месячных окна подписки:
«Модели Grok» (`auto`) и «Другие модели» (`api`). Журнал расхода (`backend.usageLog`) читает
события дашборда и сохраняет локальный JSONL; поддержаны авторизация `~/.grok/auth.json`,
`GROK_AUTH_CONTENT` и прежние пути Cursor. Projector отдаёт лимиты через `/api/agent/usage/cursor`,
пока плагин включён.

## Сборка

```bash
vp run build:plugin:cursor
```

Скрипт запускает `vp build --config plugins/cursor/vite.config.ts` и пишет
`plugins/cursor/dist/server.cjs`. Исходники импортируют типы сервера только через
`src/api.ts`; в собранном модуле нет runtime-импортов `@ai-projector/*`, поэтому файл можно
загрузить в процесс сервера как есть.

## Установка

Положите каталог `plugins/cursor` (с собранным `dist/server.cjs`) в каталог плагинов Projector,
включите плагин и подтвердите доверие к серверному коду. Без доверия код не выполняется.

## Проверка

```bash
PROJECTOR_TEST_CURSOR=1 vp test run plugins/cursor/tests/live.test.mjs
```

Тест собирает плагин, устанавливает его во временный data-dir, подтверждает доверие, включает,
запускает настоящий `agent agent stdio`, проверяет ACP handshake, `agent usage --json` и короткий
ответ модели. Без переменной окружения тест пропускается, потому что зависит от установленного
Grok CLI, авторизации и расходует небольшой лимит подписки.
