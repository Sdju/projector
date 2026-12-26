# Упрощение архитектуры Projector

Цель — сократить число мест, которые нужно синхронно менять при добавлении поля, операции или настройки. Выводы основаны на статическом ревью. Сценарий потери состояния ниже требует воспроизведения на временных данных. Числа отражают исходный срез кода и служат ориентирами для ревью.

## 6. Консолидировать мелкие настройки в `settings.json` и доверие в `trust.json`

В `$XDG_DATA_HOME/projector` часть настроек уже объединена через `settings-store` (`settings.json`: `editor`, `keybindings`, `filesExclude`, `actionOrder`, `hiddenActions`, `judge`, `agentFeatures`, `appearance`) и `createTrustStore` (`trust.json`: `presets`, `roles`, `devcontainer`, `appearance`, `widgets`, `workflows`). Старые файлы переносит отдельный скрипт `node packages/server/app/migrations/migrate-settings.ts` при остановленном сервере.

- [ ] Оценить перенос настроек интерфейса из `launcher.json` в `settings.json` (требует синхронного обновления чтения в `packages/cli/app/desktop.ts` и OS-адаптерах `darwin`/`linux`/`windows`, а также выноса часто обновляемых счётчиков `usage` в отдельное runtime-состояние).
- [ ] Оставить отдельными: секреты и учётные данные (`integrations.json`, `hub.json`, `openai-gateway.json`, `chatgpt-personal-access.json`, `agent/launch.json`, токены), часто перезаписываемые кэши и runtime-состояние (`update.json`, `agent/recent-runs.json`, `usage`) и крупные доменные коллекции (`projects.json`, `agent/{presets,roles,routers,bots,mcp,hooks}.json`, `plugins.json`).

## Как проверять изменения

Соблюдать [границы FEOD](../architecture.md), [контракты команд](../ide-commands.md) и [порядок диагностики](../session-notes.md). При ревью сравнивать число мест изменения, владельцев состояния и операций записи. Размер файла сам по себе не определяет границу модуля.

Для каждого изменения запускать адресные проверки, например:

```bash
vp test run packages/server/tests/agent-presets.test.mjs --bail 1
vp test run packages/client/tests/sidebar-layout-browser.test.mjs --bail 1
vp run types
vp run architecture
```

Перед проверками работающего сервера проверить `/api/health` и `/api/status`. Браузерные проверки выполнять без кэша. Перед коммитом или PR выполнить `vp run check`. Закрытые пункты удалять по [правилам каталога](README.md).
