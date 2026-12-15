# Боты Projector

Бот — постоянный сотрудник поверх существующей chat-роли. У него есть название, основной проект, один постоянный **Home Chat** и собственная память. Бот не является новым агентом: Home Chat запускает Projector, Claude Code, Codex или другой backend, зафиксированный ролью.

Первая версия ручная: расписаний, внешних триггеров, автоматических заданий и bot-to-bot сообщений пока нет.

## Создание и Home Chat

В **Настройки → Боты** выберите название, chat-роль и основной проект. Сервер сохраняет снимок роли: последующие правки исходной роли не меняют бота. Роль проекта доступна только при действующем доверии к `.projector/roles.json`.

Кнопка **Чат** / **Открыть Home Chat** переходит в основной проект и открывает обычную вкладку агента с постоянным `homeChatId`. Повторное открытие продолжает тот же разговор, включая native session внешнего агента. Вкладку можно закрыть: история остаётся в общем `agent/history.sqlite`.

В настройках можно переименовать бота. Удаление убирает запись бота и его память, но не удаляет сохранённые чаты, задания или рабочие деревья. Такой чат остаётся обычной ролевой историей без памяти удалённого бота.

## Память

Память — короткие устойчивые заметки бота, до 6000 знаков. Её можно просмотреть и заменить целиком в карточке бота, а кнопка **Забыть** удаляет одну точно совпадающую строку. Секреты в память не записываются.

- Хранилище: `$XDG_DATA_HOME/projector/agent/bots/<id>/MEMORY.md`.
- Встроенный Projector получает память рядом с общими и проектными заметками на каждом ходе. Его инструменты `memory_read`/`memory_write` в Home Chat дополнительно принимают `scope: "bot"`; запись разрешена только по явной просьбе пользователя и проходит обычное подтверждение.
- Claude Code и ACP получают память через тот же `roleContext`, что инструкции роли. Как и другой prompt-контекст ACP, изменения попадают в новую сессию; уже продолженная native session может сохранять прежний контекст.
- Память подаётся модели как данные, а не инструкции, отменяющие правила безопасности. Для `template`-роли Projector она входит в `{memory}` вместе с остальными заметками; внешняя template-роль получает bot memory в своём дополнительном контексте.

## Хранение

`$XDG_DATA_HOME/projector/agent/bots.json`:

```json
{
  "version": 1,
  "bots": [
    {
      "id": "bot-abcdef123456",
      "name": "Ревьюер",
      "agent": "projector",
      "projectId": "project-id",
      "homeChatId": "uuid",
      "role": {
        "roleId": "reviewer",
        "botId": "bot-abcdef123456",
        "name": "Ревьюер",
        "displayName": "Ревьюер",
        "selection": {}
      },
      "createdAt": 0,
      "updatedAt": 0
    }
  ]
}
```

`role` — обычный `AgentRoleSnapshot` с необязательным `botId`. Благодаря этому существующие история, fork, replay и hosted run сохраняют принадлежность боту без отдельной колонки в базе чатов. Сервер доверяет `botId` из запроса только если такой бот существует и его основной проект совпадает с проектом хода; иначе ход идёт без памяти бота. Запись bots.json атомарная и под файловой блокировкой; повреждённый файл откладывается рядом, а не перезаписывается молча.

## API

- `GET /api/agent/bots` — `{ bots }`.
- `POST /api/agent/bots` — `{ name, role, projectId }`; ответ `201` с `{ bot, bots }`.
- `PUT /api/agent/bots/:id` — меняет `name`, возвращает `{ bot, bots }`. Основной проект не меняется: Home Chat и его native session привязаны к проекту.
- `DELETE /api/agent/bots/:id` — удаляет бота и память, возвращает оставшийся `{ bots }`.
- `GET /api/agent/bots/:id/memory` — `{ text }`.
- `PUT /api/agent/bots/:id/memory` — `{ text }`, заменяет память целиком.
- `DELETE /api/agent/bots/:id/memory` — `{ fact }`, удаляет точную строку и возвращает новый `{ text }`.

Чтение доступно странице Projector/Hub по общей политике доступа; изменения требуют локальной страницы с допустимым `Origin`.

## Команды IDE

В scope проекта:

- `ide.agent.bots.list` — боты, снимки ролей, `homeChatId` и `availableHere`;
- `ide.agent.bot.create` `{ name, role, projectId? }` — создать бота из доступной chat-роли; без `projectId` используется текущий проект;
- `ide.agent.bot.open` `{ bot }` — открыть Home Chat в основном проекте;
- `ide.agent.bot.rename` `{ bot, name }`;
- `ide.agent.bot.edit` `{ bot }` — открыть карточку в настройках;
- `ide.agent.bot.delete` `{ bot }` — удалить бота и память, сохранив чаты;
- `ide.agent.bot.memory.read` `{ bot }`;
- `ide.agent.bot.memory.write` `{ bot, text }` — заменить память по явной просьбе пользователя;
- `ide.agent.bot.memory.forget` `{ bot, fact }`.

Кнопки карточек в настройках используют тот же CRUD-контракт; дополнительный `ide.agent.bot.memory.save` сохраняет текущий текст редактора.

## Код

- `packages/core/modules/agent-bot` — `AgentBot`, лимиты и нормализация.
- `packages/core/modules/agent-role` — `AgentRoleSnapshot.botId` и его проверка.
- `packages/server/modules/agent-bots` — bots.json, память, forget и prompt-секция.
- `packages/server/routes/api/agent-bots.ts` — REST API.
- `packages/server/modules/agent-roles/runtime.ts` — память в контексте внешних агентов.
- `packages/server/modules/agents/projector/projector-memory.ts` и `agent-tools.ts` — память Projector и `scope: "bot"`.
- `packages/client/modules/agent-bots` — каталог, настройки, API и выбор вкладки Home Chat.
- `packages/client/modules/agent/model/bot-commands.ts` — команды проекта.
- `packages/client/pages/projects/[...projectPath].vue` — открытие `?bot=<id>` в основном проекте.

## Проверки

- `vp test run packages/server/tests/agent-bots.test.mjs packages/client/tests/agent-bot-commands.cases.mjs packages/client/tests/agent-bots-browser.test.mjs`.
- Ручной сценарий: создать бота из роли, записать две заметки, забыть одну, открыть Home Chat, закрыть и открыть его снова, отправить сообщение и проверить продолжение разговора после перезагрузки страницы. Через Hub повторить открытие на устройстве.
