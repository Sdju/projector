# Упрощение архитектуры Projector

Цель — сократить число мест, которые нужно синхронно менять при добавлении поля, операции или настройки. Выводы основаны на статическом ревью. Сценарий потери состояния ниже требует воспроизведения на временных данных. Числа отражают исходный срез кода и служат ориентирами для ревью.

Сначала закрыть перенос группы боковой панели (§1). Исправления отделить от массового переноса кода. Затем можно независимо двигаться по клиентскому API (§2–3), чату и рабочей области (§4–5). Обобщать UI (§6) после сравнения конкретных сценариев.

## 1. Сохранять перенос группы боковой панели целиком

- [ ] В [sidebar-layout.ts](../../packages/client/modules/workspace/lib/sidebar-layout.ts#L99) воспроизвести перенос на другую сторону с одновременной сменой выравнивания. Сейчас `align()` пишет `sidebar-align:<projectId>` до того, как `saved.update()` запишет `sidebar-layout:<projectId>`. В [браузерном тесте](../../packages/client/tests/sidebar-layout-browser.test.mjs) разрешить первый PUT и отклонить второй. Сравнить UI и сохранённое состояние после перезагрузки.
- [ ] Вычислять следующее состояние чистой функцией перемещения группы и сохранять одной операцией. Вариант внутренней модели — `{ left: { start, end }, right: { start, end } }`, где каждый список содержит ID корневых групп в порядке показа. Каждый ID принадлежит ровно одному списку. Дочерние секции перемещаются с корнем.
- [ ] Выбрать минимальное изменение формата. [Клиент](../../packages/client/modules/workspace/lib/action-order.ts#L57) и [сервер](../../packages/server/routes/api/ide/hidden-actions.ts#L44) принимают один `scope` и массив строк. Сравнить один версионированный ключ с кодированием на границе хранения и пакетное обновление двух ключей под одной блокировкой. Сохранить проверку доступа, лимиты и чужие ключи. При отказе записи оставить прежнюю раскладку. При потере ответа свериться с сервером.
- [ ] Проверить миграцию с глобального `sidebar`, смешанных старых и проектных настроек, пустого проекта и повторного открытия. Сохранить глобальную область действия старой сортировки до явного выбора проектной раскладки. Видимость действий оставить независимой. Сохранить места скрытых и временно недоступных групп.
- [ ] В Chromium проверить drag до и после элемента, смену выравнивания, быстрые последовательные переносы, отключение правой панели, мобильный режим и возврат на desktop. Проверить сохранение ввода и экземпляров секций через `Teleport`. Дополнить [серверные тесты](../../packages/server/tests/hidden-actions.test.mjs) отказом записи и изоляцией проектов.

## 2. Объединить однотипные JSON-запросы

- [ ] Сопоставить девять реализаций по заголовкам, кэшу, обработке пустого тела и ошибкам. Начать с [ботов](../../packages/client/modules/agent-bots/api/bots.ts), [расписаний](../../packages/client/modules/agent-bots/api/routines.ts), [роутеров](../../packages/client/modules/agent-routers/api/routers.ts), [ролей](../../packages/client/modules/agent-roles/api/roles.ts) и [пресетов](../../packages/client/modules/agent-presets/api.ts). Затем проверить [группы](../../packages/client/modules/agent-bots/api/groups.ts), [проектные роли](../../packages/client/modules/agent-roles/api/project-roles.ts), [Судью](../../packages/client/modules/agent/modules/settings/api/judge.ts) и [виджеты](../../packages/client/modules/widget-runtime/project-api.ts).
- [ ] Вынести совпадающее поведение в небольшую функцию `requestJson<T>` в `packages/client/common/utilities/`. URL, тип результата и текст ошибки оставить у владельца операции. Уточнить, кто сериализует тело, чтобы избежать двойного JSON-кодирования. Сохранить пользовательские заголовки, AbortSignal, HTTP-статус у ошибок групп и сообщение сервера.
- [ ] Закрепить тестами GET без тела, PUT с JSON, 204, невалидный JSON при 200, ошибку без JSON, отмену и запрос через Hub. Проверить [deviceUrl](../../packages/client/common/utilities/device-url.ts) в контексте реального транспорта. Изменения поведения при пустом ответе согласовать с потребителями отдельно. Потоки, файлы, Hub и специализированные транспорты оставить за пределами первой миграции.

## 3. Убрать двойное объявление контрактов

- [ ] Перенести `OnboardingAgentItem`, `OnboardingCatalogPlugin` и `OnboardingState` из [клиента](../../packages/client/modules/onboarding/api.ts) и [сервера](../../packages/server/modules/onboarding/onboarding.ts) в публичный `packages/core/modules/onboarding/index.ts`. Использовать type-only импорты, сохранить внешние точки импорта при необходимости.
- [ ] Проверить типы и оба набора тестов [клиента](../../packages/client/tests/onboarding.test.mjs) и [сервера](../../packages/server/tests/onboarding.test.mjs). Сверить ответы проверки, завершения и пропуска настройки. Дальше искать совпадающие контракты по фактическому обмену данными. Локальные модели отображения оставить у клиента.

## 4. Сократить API сессии чата

- [ ] В [chat-session.ts](../../packages/client/modules/agent/model/chat-session.ts) убрать повторное перечисление 53 полей без переименования среди 68 полей результата. Вернуть `agent` один раз, рядом оставить вычисляемые данные представления, доступность, заголовок и показ секретов. Проверить псевдонимы `key → chatKey`, `commands → agentCommands` и привязку методов к объекту.
- [ ] Перевести [AgentChat.vue](../../packages/client/modules/agent/ui/AgentChat.vue), [bindings](../../packages/client/modules/agent/model/chat-bindings.ts), [features](../../packages/client/modules/agent/model/chat-features.ts), [composer](../../packages/client/modules/agent/model/chat-composer.ts) и [interactions](../../packages/client/modules/agent/model/chat-interactions.ts) на один путь к состоянию. Исключить параллельные обращения `session.turns` и `session.agent.turns`. Сохранить реактивность Vue.
- [ ] Зарегистрировать очистку рядом с `agent.attach()`. Удалить прежний вызов из bindings. В [chat-state.ts](../../packages/client/modules/agent-core/model/chat-state.ts#L140) проверить счётчик подписчиков и отложенную остановку. Два представления одного чата, закрытие одного из них и быстрое повторное открытие не должны прервать ход. После закрытия последнего представления очистка выполняется один раз.
- [ ] Прогнать [agent-chat-sync-browser](../../packages/client/tests/agent-chat-sync-browser.test.mjs). Проверить черновик, очередь, редактирование, переключение сессии, восстановление доступности внешнего агента и обработку запросов разрешения.

## 5. Разделить Workspace по владельцам состояния

- [ ] Проверить 88 полей результата [workspace-core.ts](../../packages/client/modules/workspace/lib/workspace-core.ts#L298). [workspace-wiring.ts](../../packages/client/modules/workspace/lib/workspace-wiring.ts#L23) извлекает 47. При сравнении с [ProjectWorkspace.vue](../../packages/client/modules/workspace/ui/ProjectWorkspace.vue) у 13 полей не обнаружено прямых потребителей в обоих местах. Перепроверить использование внутри core и убрать лишние поля только из результата. Сохранить необходимые побочные эффекты.
- [ ] Перенести освобождение `releaseElementsDelegate`, `releaseAgentTurnEnd` и отмену `overview` к месту создания соответствующих ресурсов. Проверить порядок очистки при размонтировании и повторном открытии проекта.
- [ ] По одному собирать существующие модели файлов, Git, панелей, вкладок и мобильной навигации в именованные объекты. Передавать регистраторам команд только нужные возможности. Начать с Git и проверить, сколько мест теперь нужно менять при добавлении одного поля.
- [ ] Удалить промежуточное слияние `{ ...core, ...wiring }` в [project-workspace.ts](../../packages/client/modules/workspace/lib/project-workspace.ts), если у него не останется собственной логики. Сохранить `defineExpose` для `openFile`, `refresh`, `openTab`, `openSection` и регистрацию команд IDE.
- [ ] В Chromium проверить восстановление вкладок и терминала, несохранённый файл, фокус редактора, обновление Git после хода агента и отсутствие двойных подписок. Использовать [mobile-dock-browser](../../packages/client/tests/mobile-dock-browser.test.mjs), [plugin-workspace-browser](../../packages/client/tests/plugin-workspace-browser.test.mjs) и проверки из §1.

## 6. Проверить кандидатов на переиспользование UI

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

## 7. Консолидировать мелкие настройки в `settings.json` и доверие в `trust.json`

В `$XDG_DATA_HOME/projector` сейчас больше 25 мелких JSON-файлов, часть из которых хранит 1–3 поля (`editor.json`, `keybindings.json`, `files-exclude.json`, `hidden-actions.json`, `action-order.json`, `agent/judge.json`, `agent/features.json`, `agent/launch.json`) или повторяет одну и ту же схему доверия (`*-trust.json`).

- [ ] Ввести тонкий `settings-store` поверх `createJsonStore` в `packages/server/modules/`: один файл `settings.json` с верхнеуровневыми секциями (`Record<string, unknown>`), без знания о доменных схемах. Каждый доменный модуль читает, нормализует и обновляет только свою секцию (границы FEOD сохраняются).
- [ ] Поэтапно перенести в `settings.json` пользовательские настройки с одноразовой ленивой миграцией со старых файлов: `editor.json`, `keybindings.json`, `files-exclude.json`, `hidden-actions.json`, `action-order.json`, `appearance.json`, `agent/features.json`, `agent/judge.json`, `agent/launch.json` и настройки интерфейса из `launcher.json` (отделив счётчики `usage` в runtime-состояние). Старые файлы не удалять до успешной записи нового `settings.json`.
- [ ] Объединить 7 реестров доверия (`agent/preset-trust.json`, `agent/role-trust.json`, `agent/widget-trust.json`, `appearance-trust.json`, `devcontainer-trust.json`, `project-workflow-trust.json`, `trust-notices.json`) в единый `trust.json` с секциями по доменам и ленивой миграцией.
- [ ] Оставить отдельными: секреты и учётные данные (`integrations.json`, `hub.json`, `openai-gateway.json`, `chatgpt-personal-access.json`, токены), часто перезаписываемые кэши и runtime-состояние (`update.json`, `agent/recent-runs.json`, `usage`) и крупные доменные коллекции (`projects.json`, `agent/{presets,roles,routers,bots,mcp,hooks}.json`, `plugins.json`).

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
