# Упрощение архитектуры Projector

Цель — сократить число мест, которые нужно синхронно менять при добавлении поля, операции или настройки. Выводы основаны на статическом ревью. Сценарий потери состояния ниже требует воспроизведения на временных данных. Числа отражают исходный срез кода и служат ориентирами для ревью.

Можно независимо двигаться по рабочей области (§4) и консолидации настроек (§6). Обобщать UI (§5) после сравнения конкретных сценариев.

## 4. Разделить Workspace по владельцам состояния

- [ ] Проверить 88 полей результата [workspace-core.ts](../../packages/client/modules/workspace/lib/workspace-core.ts#L298). [workspace-wiring.ts](../../packages/client/modules/workspace/lib/workspace-wiring.ts#L23) извлекает 47. При сравнении с [ProjectWorkspace.vue](../../packages/client/modules/workspace/ui/ProjectWorkspace.vue) у 13 полей не обнаружено прямых потребителей в обоих местах. Перепроверить использование внутри core и убрать лишние поля только из результата. Сохранить необходимые побочные эффекты.
- [ ] Перенести освобождение `releaseElementsDelegate`, `releaseAgentTurnEnd` и отмену `overview` к месту создания соответствующих ресурсов. Проверить порядок очистки при размонтировании и повторном открытии проекта.
- [ ] По одному собирать существующие модели файлов, Git, панелей, вкладок и мобильной навигации в именованные объекты. Передавать регистраторам команд только нужные возможности. Начать с Git и проверить, сколько мест теперь нужно менять при добавлении одного поля.
- [ ] Удалить промежуточное слияние `{ ...core, ...wiring }` в [project-workspace.ts](../../packages/client/modules/workspace/lib/project-workspace.ts), если у него не останется собственной логики. Сохранить `defineExpose` для `openFile`, `refresh`, `openTab`, `openSection` и регистрацию команд IDE.
- [ ] В Chromium проверить восстановление вкладок и терминала, несохранённый файл, фокус редактора, обновление Git после хода агента и отсутствие двойных подписок. Использовать [mobile-dock-browser](../../packages/client/tests/mobile-dock-browser.test.mjs), [plugin-workspace-browser](../../packages/client/tests/plugin-workspace-browser.test.mjs) и проверки переноса групп боковой панели из `sidebar-layout-browser`.

## 5. Проверить кандидатов на переиспользование UI

Совпадающие фрагменты исходников дают повод сравнить поведение. Извлекать общий код только при совпадении ответственности и сценариев изменения.

| Пара компонентов                                | Что сравнить                                            |
| ----------------------------------------------- | ------------------------------------------------------- |
| WorkflowPresetsSection и WorkflowCatalogSection | Каркас каталога, пустые состояния, действия строк       |
| AgentInboxNotice и AgentInboxRow                | Представление события и переход к нему                  |
| AgentChatRoleCard и AgentPresetCard             | Каркас карточки, меню и фокус                           |
| AgentRoleBotTab и AgentBotSettings              | Поля формы, валидация и сохранение                      |
| WorkflowGraphModal и ImageModal                 | Масштабирование, перемещение, закрытие и возврат фокуса |

- [ ] Для каждой пары отделить совпадения CSS от повторяющегося поведения. Сначала проверить имеющиеся компоненты UI. Доменную логику оставить в профильном модуле. Если общий компонент требует набора флагов для каждого потребителя, ограничиться общей механикой или оставить реализации отдельно.
- [ ] Для изменённых пар проверить оба экрана в Chromium на узкой и широкой раскладках, клавиатурную навигацию и контекстное меню. Для модальных окон дополнительно проверить масштаб и drag у границ.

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
