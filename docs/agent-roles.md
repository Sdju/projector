# Роли агентов

Контракты служебных, глобальных chat-ролей и проектных ролей. Инструкция для агента по проектированию ролей — `packages/server/modules/agents/projector/system-skills/agent-roles/SKILL.md`. Готовые стартовые запросы описаны отдельно в [agent-presets.md](agent-presets.md).

## Виды ролей и хранилище

1. **Служебные роли** (`doctor`, `lens`, `judge`, `listener`, `commit-message`) — встроенные одиночные вызовы Projector без инструментов и истории. Нельзя удалить или запустить как чат, фоновое задание или `task`.
2. **Глобальные chat-роли** — пользовательские пресеты (агент, `selection` контролов, `permissionMode`, `isolate`, `displayName`, `avatar`, `prompt`, `template`, `skills`, `mcp`). Хранятся вместе с переопределениями служебных ролей в `$XDG_DATA_HOME/projector/agent/roles.json` (атомарная запись, права `0600`). Порядок массива `roles` — порядок в навигации настроек и в меню новой сессии; его меняют перетаскиванием в боковой панели настроек, `PUT /api/agent/roles/order` или `ide.agent.roles.reorder`. Служебные роли в этом списке не переставляются. Повреждённый JSON переносится в `roles.json.broken-<время>`, служебные роли откатываются к наследованию, chat-роли не загружаются.
3. **Проектные роли** — chat-роли в `.projector/roles.json` репозитория; неактивны без явного доверия к текущему хешу файла.

## Служебные роли

| Роль             | Использование                                    | Модель по умолчанию                    | Настраиваемый `prompt`                                |
| ---------------- | ------------------------------------------------ | -------------------------------------- | ----------------------------------------------------- |
| `doctor`         | `form-doctor.ts`, `answer-doctor.ts`             | Модель чата → 1-я активного провайдера | Нет (игнорируется)                                    |
| `lens`           | `agent-lens.ts`                                  | Модель чата → 1-я активного провайдера | Нет                                                   |
| `judge`          | `judge/verdict.ts`                               | Модель чата → 1-я активного провайдера | Нет                                                   |
| `commit-message` | `workspace/git-commit.ts`                        | 1-я активного провайдера               | Да (системный промпт; очистка возвращает стандартный) |
| `listener`       | `agent-roles/listener.ts`, `/api/agent/listener` | 1-я доступная `speech.transcribe`      | Да (контекст распознавания ≤ 1000 знаков)             |

- **Разрешение модели**: `serviceRoleSelection(id, fallback)` возвращает `{ ...fallback, ...role.selection }` — явный выбор роли побеждает модель чата; исчезнувший провайдер не ломает вызов (срабатывает обычный fallback `resolveOpenAIProvider`). Текстовые служебные роли снижают размышления через `quietChatModel`.
- **Судья (`judge`)**: политика (`show`, `auto`, `maxRisk`, `confidence`) хранится отдельно от роли. Судья получает текущее действие, до 4 недавних реплик пользователя с контекстом, до 4 ручных решений и до 4 итогов инструментов текущего запуска (имя, краткая цель, статус, exit code) и за один вызов оценивает риск и соответствие указаниям пользователя. Авторазрешение требует допустимого риска, уверенности и **явного отсутствия противоречия контексту**. При поступлении нового указания/отказа во время проверки или если модель пропустила проверку контекста при допустимом риске, Судья **повторяет оценку ровно один раз**. Результаты других инструментов и разовые разрешения проверку не прерывают.

### Media-роли и Listener (диктовка)

- Media-роль указывает `media: { capability }` (`image.generate` | `speech.synthesize` | `speech.transcribe` | `video.generate`). Сейчас такая роль одна — `listener` (`speech.transcribe`).
- Выбор хранится в общем поле `selection.provider` в формате **`providerId:model`** (без отдельного ключа в хранилище и API).
- `prompt` у `listener` (до **1000** знаков) — подсказка распознаванию (термины, имена), передаётся адаптерам с поддержкой `prompt` (OpenAI `/audio/transcriptions`, OpenRouter).
- В карточке Listener можно выбрать язык диктовки. По умолчанию модель определяет язык автоматически. В `ide.agent.roles.set` и `PUT /api/agent/roles/listener` поле `language` принимает двухбуквенный код языка (например, `ru`). Пустая строка возвращает автоопределение, пропуск сохраняет прежний выбор. Язык в запросе транскрипции имеет приоритет над настройкой роли. Поддержка зависит от модели.
- **Контракт диктовки**: браузер записывает до 5 мин и конвертирует в WAV 16 кГц моно. `POST /api/agent/listener/transcribe` принимает `audio/*` до **22 МБ base64 (16 МБ звука)** с проверкой `Origin`. `listenerTranscribe()` **не создаёт медиа-задачу и не сохраняет аудио на диск** (живёт только в памяти запроса); расход пишется в аналитику как задача `dictation`. Ошибки: нет модели → `409`, отказ провайдера → `502`.

## Chat-роли и неизменяемость снимка (`AgentRoleSnapshot`)

- Роль применяется **один раз при открытии чата** и фиксируется снимком `AgentRoleSnapshot` в `chats.role` (`history.sqlite`). Сменить роль внутри уже начатого чата нельзя.
- **Следствия снимка**:
  - правка или удаление роли не меняет и не ломает начатые чаты;
  - форк чата сохраняет тот же снимок;
  - смена модели внутри ролевого чата меняет только снимок этого чата, не затрагивая `agentDefaults`;
  - `displayName` и `avatar` (PNG/JPEG/WebP/GIF ≤ **2 МБ**, хранятся в `$XDG_DATA_HOME/projector/agent/role-avatars/`) также фиксируются в снимке.
- Необязательный `botId` означает, что это Home Chat постоянного бота. Он сохраняется в том же снимке и подключает bot-scope память; см. [боты](agent-bots.md).
- Пустое значение в `selection` наследует умолчание агента. `permissionMode`: `default` | `auto` | `bypassPermissions`. `isolate: true` включает изолированную git-копию при запуске фонового задания.

## `prompt`, `template: true`, `skills` и `mcp`

Все четыре поля входят в `AgentRoleSnapshot` и фиксируются на момент старта чата/задания.

- **`prompt`** (до **8000** знаков):
  - При `template` выключенном: **добавляется** к штатному системному промпту агента (Projector — в конец системного промпта; Claude Code — в `systemPrompt.append`; ACP — в первое сообщение сессии рядом с возможностями Projector). Базовые инструменты и правила безопасности сохраняются.
  - При **`template: true`**:
    - Подстановки: `{system}` (базовый промпт Projector), `{features}` (включённые возможности, **уже включает виджеты** — не дублируйте с `{widgets}`), `{widgets}`, `{project}` (путь + `AGENTS.md`/`CLAUDE.md`), `{memory}`, `{skills}`, `{mcp}`, `{role}` (`Роль «…»`), `{summary}` (сжатая история). Неизвестные `{…}` остаются как есть.
    - **У Projector шаблон полностью заменяет системный промпт**: без `{system}` базовые правила, инструменты и границы безопасности не попадут в модель.
    - **У внешних агентов шаблон дополняет их промпт**, при этом раскрываются **только `{role}`, `{project}` (только путь, без `AGENTS.md`/`CLAUDE.md`) и `{skills}`**; остальные подстановки (`{system}`, `{features}`, `{widgets}`, `{memory}`, `{mcp}`, `{summary}`) пусты.
    - В `task` `{system}` — собственный промпт `task`, `{project}` — папка проекта.
- **`skills` и `mcp` — семантика трёх состояний**:
  - **`undefined` (поле отсутствует)**: все доступные. Для **внешнего агента** навыки Projector и пользовательский `agent/mcp.json` при этом передаются только при включённой возможности **`shared` («Навыки и MCP Projector»)**; проектный `.mcp.json` передаётся и без `shared`.
  - **`[]` (пустой массив)**: никакие (выключает набор полностью).
  - **`[...]` (явный список имён)**: только перечисленные.
    - Projector фильтрует MCP до подключения и разрешает `use_skill` только для выбранных навыков.
    - Claude Code при явном списке MCP получает только их (`strictMcpConfig`, включая `projector-ide`, если возможность включена).
    - ACP-агенты получают выбранные серверы из `.mcp.json` и пользовательского `agent/mcp.json`, если тип сервера поддерживается их `mcpCapabilities`.
    - Нативные навыки внешних агентов списком роли не отключаются — роль лишь передаёт пути к `SKILL.md` / `commands/<имя>.md` в промпт.
  - **Отсутствующие имена** не приводят к ошибке: Projector просто опускает их, а внешнему агенту перечисляет как недоступные.
  - Роль не создаёт навыки/MCP и не меняет хуки или `allowed-tools` агента.

## Проектные роли (`.projector/roles.json`)

- Хранят chat-роли (`kind: "chat"`) **как для Projector, так и для внешних агентов**; отклоняются только не-`chat` записи и зарезервированные id служебных ролей (`isServiceRoleId`). Порядок в файле меняют перетаскиванием в настройках проекта, `PUT /api/agent/project-roles/order` или `ide.agent.projectRoles.reorder` (как любая запись, это отзывает доверие).
- Действуют только в своём проекте и перекрывают глобальную роль с тем же `id`.
- **Доверие и безопасность**:
  - Пока файл не доверен, роли полностью неактивны (скрыты из меню, фоновых заданий и `task`).
  - Доверие привязано к SHA-256 содержимого и хранится в секции `roles` файла `$XDG_DATA_HOME/projector/trust.json` (`0600`, ключ — realpath проекта).
  - **Любая правка файла отзывает доверие** (включая запись через API с `afterWrite: "reset"`, даже если байты совпали).
  - Симлинк `.projector` или `.projector/roles.json`, указывающий за пределы корня проекта, не читается и не может быть доверен.

## Фоновые задания и `task`

- **Фоновые задания** (`POST /api/agent/jobs`, `ide.agent.job.start`): принимают `role` (если передан и `backend`/`agent`, не совпадающий с ролью — `400`), а также `model` и `selection` (`model` перекрывает `selection.model`, выбор роли и router). Прямой POST сохраняет прежний `selectionFrom` с произвольными backend-specific control id; у команд `ide.agent.job.start` на границе действует безопасный allowlist полей модели и усилия, поэтому через команды нельзя менять режим разрешений. Снимок роли (`job.role`), `selection`, `permissionMode` и `isolate` записываются в `job.json`, поэтому `retry` и `fork` не зависят от последующих правок роли. Служебные роли и недоверенные проектные роли отклоняются.
- **`task`** ([agent-task.md](agent-task.md)): read-only субагент Projector. Принимает **только chat-роль Projector** (без указания наследует роль текущего чата). **Служебные роли и роли внешних агентов отклоняются.**

## Точки входа в коде и проверки

- **Core**: `packages/core/modules/agent-role` (`AgentRole`, `AgentRoleSnapshot`, нормализация, `resolveRoleSelection`, `mediaModelSelection`).
- **Server**: `packages/server/modules/agent-roles` (`store.ts`, `project.ts`, `listener.ts`, `runtime.ts`, `avatars.ts`), `packages/server/modules/agent-mcp`, `packages/server/modules/agent/role-store.ts`, `packages/server/modules/agents/projector/projector-system.ts`, роуты `routes/api/agent-roles.ts`, `routes/api/agent-listener.ts`, `routes/api/agent-project-roles.ts` (мутации требуют совпадающего `Origin`).
- **Client**: `packages/client/modules/agent-roles`, `packages/client/modules/agent-core/model/role-apply.ts`, команды `ide.agent.roles.*`, `ide.agent.role.{open,edit}`, `ide.agent.projectRoles.*`. В project scope доступны `ide.agent.roles.create` (`name`, `agent`, необязательные настройки), `ide.agent.roles.save` и `ide.agent.roles.delete` для глобальных chat-ролей; агенту не требуется открытая страница настроек. Перестановка вложенных страниц настроек общая: `SettingsSection.reorder` и `SettingsItem.locked` в `packages/client/modules/settings`.
- **Ключевые тесты**: `packages/server/tests/agent-roles.test.mjs`, `agent-project-roles.test.mjs`, `agent-listener.test.mjs`, `agent-mcp.test.mjs`, `projector-task.test.mjs`.
