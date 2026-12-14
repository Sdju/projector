# Overlay и хуки чата для плагинов: что осталось

Рабочий документ: только незакрытые пункты. Стабильные `data-*` атрибуты чата (`data-chat-key`, `data-turn-id`, `data-turn-role`, `data-turn-index`, `data-message-part`, `data-part-key`, `data-md-block`, `data-streaming`), `api.has(feature)`, событийный контракт `api.chat` (`onMessageMount`, `onMessageUpdate`, `onMessageUnmount`, `getMessages`) и глобальный слой `shell.overlay` (`api.overlays.register` + `PluginOverlayHost.vue`) уже реализованы (см. [plugins.md](../plugins.md)). Overlay достаточен для маскота в духе whale-girl; чат фичи на хост-LLM и шина tool/job — [plugin-agent-loop](plugin-agent-loop.md), не слоты Cordis (`settings.section`, `sidebar.panellist`, `main`). Слоты навигации хоста в API v1 не закладывать без отдельного продуктового спроса.

## Что осталось

1. **Слот `chat.message.actions`.**
   - Декларативный слот действий рядом с `.turn-footer` в `AgentTurn.vue` (работающий во всех трёх хостах: `AgentChat`, `AgentTaskView` включая readonly-режим, и `AgentJobTab`), передающий plain-object snapshot без внутренних полей (`injected`, `run`, `tail`, `worktree`).
   - Проверить жизненный цикл и производительность на длинных чатах (200+ turn без виртуализации), а также браузерные сценарии (смена чата, подгрузка к верху, стриминг, Answer Doctor, disable во время mount).

2. **Уведомления в `PluginContext`.**
   - В `PluginContext` есть настройки (`api.settings`), но нет API для показа уведомлений пользователю (например, через `UiNoticeHost`).

3. **Дополнительные текстовые расширения чата (опционально).**
   - `chat.message.text` / host-рендерер markdown-расширений отложены: `AgentMarkdown` рендерит `v-html` по блокам с перерисовкой открытого блока при стриминге. Нужно решить, достаточно ли `data-*` + `shell.overlay` для сценариев вроде glossary.

## Открытые вопросы

- `shell.overlay`: один слой на окно или на вкладку/чат; кто владеет `pointer-events`, `z-index` и закрытием по Escape?
- Отдавать ли плагину `element` сообщения (риск мутации DOM) или только `DOMRect`/якорь?
- Нужен ли `chat.message.text` или для glossary достаточно `data-*` + `shell.overlay`?
- Как плагин узнаёт о завершении стриминга: достаточно `data-streaming` или нужно отдельное событие?
- Не раздувает ли добавление уведомлений в `PluginContext` контракт `apiVersion: 1`?
- Ограничивать ли число одновременных overlay-узлов и подписок на плагин, и как это диагностировать в настройках?
