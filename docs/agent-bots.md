# Боты Projector

Бот — постоянный сотрудник поверх существующей chat-роли. У него есть название, основной проект, один постоянный **Home Chat** и собственная память. Бот не является новым агентом: Home Chat запускает Projector, Claude Code, Codex или другой backend, зафиксированный ролью.

Бот умеет просыпаться по расписанию и выполнять промпт в Home Chat без открытой вкладки: расписания, ручной **Запустить сейчас**, очередь пробуждений и запись активности уже есть. Внешних триггеров (webhook, GitHub, Telegram), обязательств/items и bot-to-bot сообщений пока нет.

## Создание и Home Chat

В **Настройки → Боты** выберите название, chat-роль и основной проект. Сервер сохраняет снимок роли: последующие правки исходной роли не меняют бота. Роль проекта доступна только при действующем доверии к `.projector/roles.json`.

Кнопка **Чат** / **Открыть Home Chat** переходит в основной проект и открывает обычную вкладку агента с постоянным `homeChatId`. Повторное открытие продолжает тот же разговор, включая native session внешнего агента. Вкладку можно закрыть: история остаётся в общем `agent/history.sqlite`.

В настройках можно переименовать бота. Удаление убирает запись бота и его память, но не удаляет сохранённые чаты, задания или рабочие деревья. Такой чат остаётся обычной ролевой историей без памяти удалённого бота.

## Расписания и серверный Home Chat

В карточке бота раздел **Расписания** создаёт, меняет, приостанавливает, возобновляет, запускает вручную и удаляет routines. Расписание хранит название, промпт и один из трёх видов:

- `interval` — каждые `everyMs` миллисекунд, не чаще раза в минуту;
- `fixed_time` — локальное время сервера `HH:MM` и необязательные дни недели (`0` — воскресенье, `6` — суббота); при пересчёте слота после перехода на летнее/зимнее время время суток берётся заново;
- `once` — один запуск в будущий момент `runAt`.

У каждого расписания видны `nextRunAt`, последний статус (`never`, `queued`, `running`, `succeeded`, `failed`, `missed`, `interrupted`, `skipped`) и `lastError`; ниже показана **Активность** — последние запуски с причиной, ошибкой и кратким результатом. Ошибка последнего запуска также остаётся в карточке до следующего успеха или возобновления.

Промпт выполняется серверным ходом Home Chat без HTTP-запроса Projector к самому себе: общий `runHeadlessChatTurn` поверх `runAgent` создаёт обычный run record, запускает Projector или внешнего агента через штатный hosted-раннер и записывает вопрос и ответ в ту же историю чата по каноническому ключу `<backend>:<projectId>:<homeChatId>`. Пока ход идёт, открытая вкладка Home Chat может присоединиться к его `runId`; после завершения маркер run из истории удаляется. Пользовательское сообщение помечается как запуск по расписанию с названием routine; роль бота и его память применяются как в обычном Home Chat. Внешний агент продолжает свою native session, Projector получает историю разговора. Запросы разрешений и вопросов пользователю в headless-ходе не показываются: инструменты, требующие интерактивного подтверждения, отклоняются, а не ждут вечно. Результат также попадает в существующий центр работ как завершённый run Home Chat и в уведомления.

Надёжность scheduler:

- расписания, очередь и журнал запусков лежат отдельно в SQLite `$XDG_DATA_HOME/projector/agent/routines.sqlite` (WAL), а не в `bots.json` и не в истории пользователя;
- слот запуска получает детерминированный `run_key` (`<routine>:schedule:<slot>` или `<routine>:manual:<requestId>`), поэтому повторный тик, рестарт или повтор Run now с тем же `requestId` не создают дубль;
- у бота одновременно не больше одного выполняющегося запуска и одного ожидающего; при занятости новый слот фиксируется как `skipped` с причиной, а не копится в очереди; ручной Run now при уже ожидающем запуске возвращает `409`;
- общий лимит одновременных запусков — 2, лимит старта — 20 запусков бота в час; тройка ошибок/прерываний подряд автоматически приостанавливает расписание и оставляет ошибку в UI до **Возобновить**;
- при перезапуске сервера `running`-запуски помечаются `interrupted` (процесс агента останавливается, открытый ответ в Home Chat получает ошибку «прервано перезапуском», автоматического повтора нет), а сохранённые `queued`-запуски продолжают работу; слот, опоздавший больше чем на 10 минут, отмечается `missed` и не выполняется неожиданно;
- приостановка запрещает новые автозапуски и пропускает ожидающий слот; уже идущий ход не отменяется. Удаление бота удаляет его расписания и журнал запусков, но сохраняет историю чата.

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

Расписания и запуски хранятся отдельно в `$XDG_DATA_HOME/projector/agent/routines.sqlite`: таблица `routines` (расписание, `next_run_at`, последний статус/ошибка, серия ошибок) и `routine_runs` (детерминированный `run_key`, триггер, слот, статус, ошибки, `agent_run_id`, id сообщений Home Chat).

`role` — обычный `AgentRoleSnapshot` с необязательным `botId`. Благодаря этому существующие история, fork, replay и hosted run сохраняют принадлежность боту без отдельной колонки в базе чатов. Сервер доверяет `botId` из запроса только если такой бот существует и его основной проект совпадает с проектом хода; иначе ход идёт без памяти бота. Запись bots.json атомарная и под файловой блокировкой; повреждённый файл откладывается рядом, а не перезаписывается молча.

## API

- `GET /api/agent/bots` — `{ bots }`.
- `POST /api/agent/bots` — `{ name, role, projectId }`; ответ `201` с `{ bot, bots }`.
- `PUT /api/agent/bots/:id` — меняет `name`, возвращает `{ bot, bots }`. Основной проект не меняется: Home Chat и его native session привязаны к проекту.
- `DELETE /api/agent/bots/:id` — удаляет бота и память, возвращает оставшийся `{ bots }`.
- `GET /api/agent/bots/:id/memory` — `{ text }`.
- `PUT /api/agent/bots/:id/memory` — `{ text }`, заменяет память целиком.
- `DELETE /api/agent/bots/:id/memory` — `{ fact }`, удаляет точную строку и возвращает новый `{ text }`.
- `GET /api/agent/bots/:id/routines` — `{ routines }` с `nextRunAt`, последним статусом и ошибкой.
- `POST /api/agent/bots/:id/routines` — `{ name, prompt, schedule, enabled? }`; ответ `201` с `{ routine, routines }`.
- `PUT /api/agent/bots/:id/routines/:routineId` — меняет `name`, `prompt`, `schedule` и/или `enabled`, пересчитывает следующий слот.
- `DELETE /api/agent/bots/:id/routines/:routineId` — удаляет расписание и его журнал запусков.
- `POST /api/agent/bots/:id/routines/:routineId/pause` — приостанавливает автозапуски и пропускает ожидающий слот.
- `POST /api/agent/bots/:id/routines/:routineId/resume` — возобновляет с ближайшего будущего слота и сбрасывает серию ошибок.
- `POST /api/agent/bots/:id/routines/:routineId/run` — `{ requestId? }`, ставит явный запуск в очередь; `202` с `{ run, routines }`, при уже ожидающем запуске `409`.
- `GET /api/agent/bots/:id/activity?limit=50` — `{ activity }`: последние запуски расписаний (`kind: "routine"`, статус, триггер, ошибка, `resultPreview`).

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
- `ide.agent.bot.memory.forget` `{ bot, fact }`;
- `ide.agent.bot.routines.list` `{ bot }` — расписания и их состояние;
- `ide.agent.bot.routine.create` `{ bot, name, prompt, schedule }` — создать расписание;
- `ide.agent.bot.routine.update` `{ bot, routine, name?, prompt?, schedule?, enabled? }`;
- `ide.agent.bot.routine.delete` `{ bot, routine }`;
- `ide.agent.bot.routine.pause` и `.resume` `{ bot, routine }`;
- `ide.agent.bot.routine.run` `{ bot, routine, requestId? }` — запустить сейчас;
- `ide.agent.bot.activity.list` `{ bot }` — последние запуски расписаний.

Кнопки карточек в настройках используют тот же CRUD-контракт; дополнительный `ide.agent.bot.memory.save` сохраняет текущий текст редактора.

## Код

- `packages/core/modules/agent-bot` — `AgentBot`, контракт расписаний, лимиты, расчёт следующего слота и ключи запусков.
- `packages/core/modules/agent-role` — `AgentRoleSnapshot.botId` и его проверка.
- `packages/server/modules/agent-bots` — bots.json, память, forget и prompt-секция.
- `packages/server/modules/agent-routines` — SQLite-хранилище расписаний и очереди, materialize слотов, overlap/лимиты, recovery, runner и периодический scheduler.
- `packages/server/modules/agent/chat-turn.ts` — общий headless turn service поверх `runAgent`, сохраняющий ход в Home Chat и центр работ.
- `packages/server/routes/api/agent-bots.ts` — REST API.
- `packages/server/modules/agent-roles/runtime.ts` — память в контексте внешних агентов.
- `packages/server/modules/agents/projector/modules/memory/projector-memory.ts` и `agent-tools.ts` — память Projector и `scope: "bot"`.
- `packages/client/modules/agent-bots` — каталог, настройки, API и выбор вкладки Home Chat.
- `packages/client/modules/agent/model/bot-commands.ts` — команды проекта.
- `packages/client/pages/projects/[...projectPath].vue` — открытие `?bot=<id>` в основном проекте.

## Проверки

- `vp test run packages/server/tests/agent-bots.test.mjs packages/server/tests/agent-routines.test.mjs packages/server/tests/agent-routines-api.test.mjs packages/client/tests/agent-bot-commands.cases.mjs packages/client/tests/agent-bot-routines-commands.cases.mjs packages/client/tests/agent-bots-browser.test.mjs packages/client/tests/agent-bot-routines-browser.test.mjs`.
- Ручной сценарий: создать бота из роли, записать две заметки, забыть одну, открыть Home Chat, закрыть и открыть его снова, отправить сообщение и проверить продолжение разговора после перезагрузки страницы. Через Hub повторить открытие на устройстве.
- Ручной сценарий proactive MVP: создать расписание с ближайшим временем или нажать **Запустить сейчас**, убедиться, что ответ появился в Home Chat и в центре работ, ошибка видна в карточке, повторный Run now не создаёт второй ожидающий запуск, а перезапуск сервера не повторяет уже начатый ход.
