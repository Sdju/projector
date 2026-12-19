# Боты Projector

Бот — постоянный сотрудник поверх существующей chat-роли. У него есть название, область работы (универсальный бот для всех проектов или привязка к конкретному проекту), один постоянный **Home Chat** и собственная память. Бот не является новым агентом: Home Chat запускает Projector, Claude Code, Codex или другой backend, зафиксированный ролью.

Бот умеет просыпаться по расписанию, по завершению делегированного задания, по одноразовому ожиданию/напоминанию и по ответу пользователя на вопрос обязательства. У него есть обязательства (items) со ссылками на задания, workflow, PR, Canvas и расписания, а его questions в статусе `needs-user` приходят в общий центр работ и отвечаются там, включая мобильный Hub. Внешних триггеров (webhook, GitHub, Telegram) и bot-to-bot сообщений пока нет.

## Создание и Home Chat

Бот включается прямо внутри редактора роли в **Настройки → Роли и боты**: откройте любую chat-роль, перейдите на вкладку **Бот**, выберите область работы (**Все проекты — универсальный бот** по умолчанию, или конкретный проект) и нажмите **Включить режим бота**. Область работы можно переключить позже прямо на той же вкладке. Все настройки самой роли (профиль, аватар, промпт, агент/модель, навыки и MCP) редактируются в тех же вкладках роли и при сохранении автоматически синхронизируются с привязанным ботом (`PUT /api/agent/roles/:id` обновляет снимок связанных ботов). Через API `POST /api/agent/bots` по-прежнему можно создать бота как из роли, так и напрямую по `agent`, с опциональным `projectId` и `allowedProjects`. Роль проекта доступна только при действующем доверии к `.projector/roles.json`.

Для универсального бота сервер автоматически создаёт собственный рабочий каталог `$XDG_DATA_HOME/projector/agent/bots/<id>/workspace` как `cwd` для Home Chat и native session; его Home Chat открывается обычной вкладкой чата в рабочем пространстве открытого (или первого) проекта с глобальным ключом истории `projectId: ""`. И в фоновых ходах, и в обычном Home Chat команды бота обслуживает сервер в области `bot:<id>`: `ide.projects.list` возвращает доступные проекты, `ide.agent.job.start` с `projectId` запускает задание в одном из них и привязывает его к боту (по завершении бот просыпается), `ide.agent.jobs.list`/`job.result`/`job.diff`/`job.log` читают задания разрешённых проектов. Внешние ACP-агенты получают те же команды через встроенный MCP-сервер `projector-ide`.

`allowedProjects` (только через API) ограничивает универсального бота списком id проектов; без поля доступны все проекты, пустой массив `[]` запрещает все. Область меняется на вкладке **Бот** или через `PUT /api/agent/bots/:id` с `projectId` (`null` — универсальный бот). При смене история Home Chat и обязательства переносятся в новую область, а native session внешнего агента начинается заново, потому что меняется рабочая папка. Бот роли проекта (`.projector/roles.json`) нельзя сделать универсальным: роль проекта доверена только внутри своего проекта, поэтому универсальным становится бот глобальной роли с тем же id, и его снимок берётся из неё. Переход в область, где у той же роли уже есть бот, отклоняется.

В боковой панели проекта (**Роли и боты**) привязанный бот отображается внутри группы своей роли (с бейджами `бот` / `бот · все`, статусом паузы и закреплённой строкой **Home Chat** над обычными чатами роли). Клик по **Home Chat** открывает вкладку агента с постоянным `homeChatId`. Повторное открытие продолжает тот же разговор, включая native session внешнего агента. Вкладку можно закрыть: история остаётся в общем `agent/history.sqlite`.

Выключение режима бота (удаление бота) убирает запись бота, его расписания, обязательства, ожидания и память, но сохраняет саму роль, сохранённые чаты, задания, рабочие деревья и рабочий каталог `workspace/` универсального бота. Такой чат остаётся обычной ролевой историей без памяти удалённого бота.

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

## Обязательства (Items)

Обязательство отвечает не «что делает процесс», а «что бот обещал довести до результата». Оно хранится отдельно от чата и заданий и не дублирует их журнал.

- Статусы: `planned → working → waiting → done`, `needs-user` и `canceled`. Каждое изменение увеличивает `revision`.
- Поля: `title`, `doneMeans` (критерий готовности), `projectId`, `chat` (id Home Chat), `links`, `question`/`questions`, `comments`, `revision`, `finishedAt`.
- Ссылки: `{ kind: "job", id }`, `{ kind: "workflow", id, runId? }`, `{ kind: "pr", url }`, `{ kind: "canvas", id }`, `{ kind: "routine", id }` и `{ kind: "url", url }`. Негодные ссылки отбрасываются при нормализации, дубли схлопываются.
- Комментарии хранят автора (`user`, `bot`, `system`) и время; вопрос `needs-user` очищается при ответе, обязательство переходит в `working`, а бот получает пробуждение с ответом как данными.
- В карточке бота (**Настройки → Боты**) есть раздел **Обязательства**: создание, смена статусов, комментарии, ответ на вопрос и удаление. Те же действия доступны через REST и команды.
- `needs-user` обязательства появляются в общем центре работ рядом с заданиями и чатами (включая удалённые устройства Hub). Там же можно ответить текстом или структурированной формой; повторный ответ на уже отвеченное обязательство отклоняется с `409`.
- Удаление бота удаляет его обязательства и журнал пробуждений, но не сохранённые чаты, задания и копии.

Хранилище — таблица `bot_items` в SQLite `$XDG_DATA_HOME/projector/agent/routines.sqlite` (WAL, права `0600`), а не `bots.json`.

## Ожидания и напоминания

Одноразовое `wait` или `reminder` будит бота в Home Chat в выбранный момент:

- создаётся с `prompt` и `fireAt` (мс или ISO), `afterMs`/`delayMs`/`minutes`, необязательными `itemId` и `requestId`;
- `requestId` даёт детерминированный ключ дедупликации: повтор запроса возвращает существующую запись;
- `fireAt` должен быть в будущем; запись может быть отменена до запуска (`canceled`);
- слот, опоздавший больше чем на `ROUTINE_LIMITS.missedGraceMs` (10 минут), помечается `missed` и не запускается неожиданно после простоя;
- одновременно действуют общие лимиты расписаний: один выполняющийся запуск у бота, два — на сервере, 20 стартов в час, плюс отдельный лимит ожидающих записей не накапливается дублями.

Ожидания и пробуждения хранятся в таблице `bot_wakes` SQLite `agent/routines.sqlite`; `GET /api/agent/bots/:id/activity` показывает и запуски расписаний, и пробуждения/ожидания. При перезапуске сервера `running`-пробуждения помечаются `interrupted` (открытый ответ Home Chat получает ошибку «прервано перезапуском», автоматического повтора нет), `pending`/`queued` продолжают работу. Повторный тик или рестарт не создаёт второй запуск.

## Пробуждение по заданиям и делегирование

Бот-оркестратор делегирует длинную работу существующим фоновым заданиям, а не создаёт новый backend или отдельный jobs UI:

- `ide.agent.job.start` из серверного набора команд бота запускает обычное задание внешнего агента только в проекте бота, с необязательной trusted chat-ролью, `model`/`selection` (allowlist безопасных полей модели и усилия на границе команды), `isolate` и `itemId`. Явный `model` перекрывает `selection.model`, выбор роли и router; режим разрешений через `selection` не меняется. Задание получает `botId`, `itemId` и `origin` Home Chat; если указан `itemId`, ссылка на задание добавляется в обязательство, а `planned` переходит в `working`.
- Набор команд сервера безопасен для unattended-хода: бот может читать список/результат/diff/log заданий, вести обязательства и ожидания и запускать задания; он не может включить `unattended`, `always`/`bypassPermissions` или слить/отбросить копию. Разрешения и вопросы делегированного задания по-прежнему решает пользователь карточкой в центре работ. Файлы и итог задания недоверенные — бот обязан сверять их с `ide.agent.job.diff`.
- Завершение задания (`done` или `error`) с `botId` ставит одно пробуждение с ключом `job:<jobId>:<messageId>` и `itemId`, если он задан. Prompt содержит краткий итог/ошибку и требует проверить result/diff/log, обновить обязательство и вернуть краткий итог в Home Chat. Ключ не даёт повторного пробуждения при повторном сканировании, рестарте или follow-up: новый ход задания меняет `messageId`.
- Завершённая работа приходит в тот же Home Chat через `runHeadlessChatTurn`, сохраняет run record, recent runs, роль/память бота и продолжает native session. Открытая вкладка Home Chat не дублирует продолжение задания: клиент пропускает задания с `botId`, потому что их будит сервер.
- Приостановка бота (`paused`) запрещает новые автоматические пробуждения и очереди (они получают `skipped` с причиной «Бот на паузе»); уже идущий ход не отменяется.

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

Расписания, запуски, пробуждения и обязательства хранятся отдельно в `$XDG_DATA_HOME/projector/agent/routines.sqlite`: таблицы `routines` (расписание, `next_run_at`, последний статус/ошибка, серия ошибок), `routine_runs` (детерминированный `run_key`, триггер, слот, статус, ошибки, `agent_run_id`, id сообщений Home Chat), `bot_wakes` (одноразовые ожидания/напоминания, завершения заданий, ответы по обязательствам, их `dedupe_key`, статус, результат и id хода) и `bot_items` (обязательства, ссылки, вопросы и комментарии).

`role` — обычный `AgentRoleSnapshot` с необязательным `botId`. Благодаря этому существующие история, fork, replay и hosted run сохраняют принадлежность боту без отдельной колонки в базе чатов. Сервер доверяет `botId` из запроса только если такой бот существует и его основной проект совпадает с проектом хода; иначе ход идёт без памяти бота. Запись bots.json атомарная и под файловой блокировкой; повреждённый файл откладывается рядом, а не перезаписывается молча.

## API

- `GET /api/agent/bots` — `{ bots }`.
- `POST /api/agent/bots` — `{ name, role, projectId }` или `{ name, agent, projectId, prompt?, selection?, skills?, mcp?, ... }`; ответ `201` с `{ bot, bots }`.
- `PUT /api/agent/bots/:id` — меняет `name`, `paused`, `agent` и/или `role` (профиль, промпт, модель, навыки, MCP), возвращает `{ bot, bots }`. Основной проект не меняется: Home Chat и его native session привязаны к проекту.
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
- `GET /api/agent/bots/:id/activity?limit=50` — `{ activity }`: последние запуски расписаний (`kind: "routine"`) и пробуждения/ожидания (`kind`: `wait`/`reminder`/`job`/`item`) со статусом, ошибкой и `resultPreview`.
- `GET /api/agent/bot-items` — `{ items }` по всем ботам с `botName` (для центра работ); `GET /api/agent/runs` также отдаёт `items` в общем потоке центра работ.
- `GET /api/agent/bots/:id/items` — `{ items }`; `POST …/items` — `{ title, doneMeans?, status?, links?, question?, questions?, comment? }` (`201` с `{ item, items }`).
- `GET /api/agent/bots/:id/items/:itemId` — `{ item }`; `PUT …/items/:itemId` — меняет `title`, `doneMeans`, `status`, `links`, `question`, `questions`; `DELETE …/items/:itemId` — удаляет запись.
- `POST …/items/:itemId/comments` — `{ text }`, добавляет комментарий пользователя; `POST …/items/:itemId/answer` — `{ text? , answers? }`, отвечает на `needs-user`, переводит в `working`, будит бота; повторный ответ — `409`.
- `GET /api/agent/bots/:id/waits` — `{ waits }`; `POST …/waits` — `{ kind?, prompt, fireAt? | afterMs? | delayMs? | minutes?, itemId?, requestId? }` (`201` с `{ wait, waits }`).
- `POST …/waits/:waitId/cancel` (или `DELETE …/waits/:waitId`) — отменяет ожидающее ожидание/напоминание; уже выполняющееся или завершённое даёт `409`.
- `PUT /api/agent/bots/:id` принимает `paused: true|false` вдобавок к `name`.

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
- `ide.agent.bot.activity.list` `{ bot }` — последние запуски расписаний и пробуждения;
- `ide.agent.bot.items.list` `{ bot }`; `ide.agent.bot.item.get` `{ bot, item }`; `ide.agent.bot.item.create` `{ bot, title, doneMeans?, status?, links?, question?, questions?, comment? }`; `ide.agent.bot.item.update` `{ bot, item, title?, doneMeans?, status?, links?, question?, questions? }`; `ide.agent.bot.item.comment` `{ bot, item, text }`; `ide.agent.bot.item.answer` `{ bot, item, text?, answers? }`; `ide.agent.bot.item.delete` `{ bot, item }`;
- `ide.agent.bot.waits.list` `{ bot }`; `ide.agent.bot.wait.create` и `ide.agent.bot.reminder.create` `{ bot, prompt, kind?, fireAt? | afterMs? | delayMs? | minutes?, itemId?, requestId? }`; `ide.agent.bot.wait.cancel` `{ bot, wait }`;
- `ide.agent.bot.pause` и `ide.agent.bot.resume` `{ bot }`.
- `ide.agent.botGroups.list` — общие чаты ботов и признак `availableHere`;
- `ide.agent.botGroup.create` `{ name, members, replyMode?, projectId?, global? }` — создать общий чат;
- `ide.agent.botGroup.open` `{ group }` — открыть вкладку общего чата;
- `ide.agent.botGroup.update` `{ group, name?, members?, replyMode? }`;
- `ide.agent.botGroup.delete` `{ group }` — удалить общий чат, сохранив самих ботов и их Home Chat;
- `ide.agent.botGroup.send` `{ group, text }` — отправить сообщение с `@ИмяБота`/`@everyone`;
- `ide.agent.botGroup.stop` `{ group, turnId? }` — остановить активные ответы в комнате.

## Общие чаты (комнаты с несколькими ботами)

В боковой панели проекта **Роли и боты** можно создать общий чат (кнопка «Создать общий чат ботов») и открыть его отдельной вкладкой `bot-group`.

- **Изоляция сессий:** каждый участник комнаты получает собственный скрытый `chatId` в `agent/history.sqlite` (отдельно от его Home Chat), поэтому в одной комнате могут работать разные backend и роли (Projector, Claude Code, Codex, ACP).
- **Адресация и режимы ответа (`replyMode`):** `mentions` (отвечают только упомянутые через `@ИмяБота` или `@everyone`), `bot` (бот по умолчанию, если никого не тегнули) и `all` (отвечают все участники). Парсер упоминаний игнорирует код, цитаты и пути к файлам (`@src/...`), а композер заранее показывает список получателей.
- **Синхронизация контекста:** перед запуском хода конкретного бота сервер собирает дельту сообщений и завершённых ответов комнаты с момента его последнего ответа здесь и передаёт её в `<quoted_room_history>` как цитируемые данные (не инструкции).
- **Хранение и API:** таблицы `bot_groups`, `bot_group_messages` и `bot_group_turns` в `agent/routines.sqlite`; REST API `GET/POST /api/agent/bot-groups`, `GET/PUT/DELETE /api/agent/bot-groups/:id`, `GET/POST /api/agent/bot-groups/:id/messages` и `POST /api/agent/bot-groups/:id/stop`. При перезапуске сервера незавершённые ответы помечаются ошибкой без автоповтора; при удалении бота он автоматически исключается из состава комнат.

Кнопки карточек в настройках используют тот же CRUD-контракт; дополнительный `ide.agent.bot.memory.save` сохраняет текущий текст редактора. В unattended-ходе бота серверный набор команд (`ide.agent.bot.*`, `ide.agent.job(s).*` — чтение, результат, diff, log, запуск задания) обслуживается без открытой вкладки; список и описания отдаются тем же `list_commands`/`describe_command`/`execute_command`.

## Код

- `packages/core/modules/agent-bot` — `AgentBot` (`paused`), контракты расписаний, обязательств (`item.ts`), ожиданий/пробуждений (`wait.ts`), лимиты и ключи запусков.
- `packages/core/modules/agent-role` — `AgentRoleSnapshot.botId` и его проверка.
- `packages/server/modules/agent-bots` — bots.json, память, forget, prompt-секция и SQLite обязательств (`items.ts`).
- `packages/server/modules/agent-routines` — SQLite расписаний и пробуждений (`db.ts`, `wakes.ts`), materialize слотов и одноразовых ожиданий, overlap/лимиты, recovery, runners (`runner.ts`, `wake-runner.ts`), scheduler (`scheduler.ts`, `wake-scheduler.ts`), пробуждения по заданиям (`job-wakes.ts`), сервисы обязательств/ожиданий (`bot-work.ts`) и серверный набор команд бота (`commands.ts`, `command-catalog.ts`, `command-jobs.ts`).
- `packages/server/modules/agent/chat-turn.ts` — общий headless turn service поверх `runAgent`, сохраняющий ход в Home Chat и центр работ; `serverCommands` включает серверный набор команд в hosted-ходе, `command-bridge.ts` регистрирует провайдер для runner-процесса.
- `packages/server/routes/api/agent-bots.ts`, `agent-bot-work.ts`, `agent-runs.ts` — REST API ботов, обязательств/ожиданий и лента центра работ.
- `packages/server/modules/agent/jobs*.ts` — необязательные `botId`/`itemId` задания и уведомление о завершении для пробуждения бота.
- `packages/server/modules/agent-roles/runtime.ts` — память в контексте внешних агентов.
- `packages/server/modules/agents/projector/modules/memory/projector-memory.ts` и `agent-tools.ts` — память Projector и `scope: "bot"`.
- `packages/client/modules/agent-bots` — каталог, настройки, разделы расписаний, обязательств и ожиданий, API и выбор вкладки Home Chat.
- `packages/client/modules/agent/model/bot-commands.ts`, `bot-work-commands.ts` — команды проекта.
- `packages/client/modules/agent/modules/jobs` — карточка `needs-user` обязательства в центре работ (`inbox-bot-item.ts`, `AgentItemRequest.vue`).
- `packages/client/pages/projects/[...projectPath].vue` — открытие `?bot=<id>` в основном проекте.

## Проверки

- `vp test run packages/server/tests/agent-bots.test.mjs packages/server/tests/agent-routines.test.mjs packages/server/tests/agent-routines-api.test.mjs packages/server/tests/agent-bot-work.test.mjs packages/server/tests/agent-bot-work-api.test.mjs packages/client/tests/agent-bot-commands.cases.mjs packages/client/tests/agent-bot-routines-commands.cases.mjs packages/client/tests/agent-bot-work.test.mjs packages/client/tests/agent-bots-browser.test.mjs packages/client/tests/agent-bot-routines-browser.test.mjs`.
- Ручной сценарий: создать бота из роли, записать две заметки, забыть одну, открыть Home Chat, закрыть и открыть его снова, отправить сообщение и проверить продолжение разговора после перезагрузки страницы. Через Hub повторить открытие на устройстве.
- Ручной сценарий stage 2: создать обязательство со ссылкой на PR, перевести в `needs-user` с вопросом, открыть центр работ (в том числе с телефона через Hub) и ответить — обязательство переходит в `working`, ответ появляется в Home Chat, дубль ответа отклоняется. Создать одноразовое напоминание и отменить второе; проверить, что после перезапуска сервера выполняющееся пробуждение становится `interrupted` без повтора, а ожидающее продолжает работу. Попросить бота делегировать задачу существующему внешнему агенту: задание получает `botId`/`itemId`, бот будится по завершению, проверяет `ide.agent.job.diff` и оставляет краткий итог в Home Chat.
- Ручной сценарий proactive MVP: создать расписание с ближайшим временем или нажать **Запустить сейчас**, убедиться, что ответ появился в Home Chat и в центре работ, ошибка видна в карточке, повторный Run now не создаёт второй ожидающий запуск, а перезапуск сервера не повторяет уже начатый ход.
