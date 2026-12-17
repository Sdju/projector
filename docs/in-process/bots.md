# Боты Projector: первичное исследование и концепт

Рабочий документ для проектирования следующих этапов. Собран 2026-12-15 по `.samples/orca`, `.samples/t3code` и открытым реализациям OpenDots/OpenDuet/OpenBot; концепт обновлён 2026-12-17. Ручные боты, Home Chat, память, расписания, обязательства (items), одноразовые waits/reminders, пробуждение по завершению задания, делегирование через существующие jobs с проверкой diff, мобильные needs-user через центр работ, серверный запуск Home Chat и объединённый UX на базе редактора ролей (вкладка «Бот» внутри карточки chat-роли + автосинхронизация роли в бота) уже реализованы и описаны в [agent-bots.md](../agent-bots.md) и [agent-jobs.md](../agent-jobs.md); здесь остаются внепроектные/кросс-проектные боты, внешние connectors, бюджеты/audit, координация нескольких ботов и дальнейшее развитие.

## Краткий вывод

**Бот — долгоживущий владелец работы, а не новый агент, бесконечный LLM-цикл или красивое имя над chat-ролью.** Он объединяет:

- постоянную личность и инструкции;
- основной разговор и отдельные рабочие беседы;
- видимую и редактируемую память;
- проекты, навыки, MCP и выданные разрешения;
- обязательства: задачи, ожидания, вопросы владельцу;
- пробуждение по сообщению, расписанию и внешнему событию;
- историю запусков, результатов и внешних ответов.

Агент продолжает исполнять ходы, job — автономную задачу, workflow — детерминированный сценарий, роль — снимок характера и запуска. Бот связывает их во времени.

Предлагаемая продуктовая формула: **локальные AI-сотрудники на уже выбранных моделях и агентах пользователя, с работой на его машинах и управлением через Projector/Hub**. Не копировать облачный компьютер Dots/Duet как обязательную часть: сначала использовать проекты, worktrees, devcontainers, браузер и MCP Projector.

## Что взять из референсов

### Dots / OpenDots

[OpenDots](https://github.com/CopilotKit/OpenDots) — открытый шаблон persistent AI coworkers. Полезные идеи:

- специалист имеет имя, роль, инструкции и персональный набор инструментов;
- Spaces отделяют рабочие документы от истории чата;
- результаты сохраняются как самостоятельные страницы, а не тонут в сообщениях;
- компьютер, файлы и браузерный профиль переживают остановку;
- опасный MCP-вызов приостанавливается карточкой approve;
- расписание запускает ход в исходном разговоре;
- текст, голос и Slack ведут к одному специалисту и его контексту.

Важное ограничение референса: OpenDots больше не поддерживается отдельно и влит в OpenBot. Его README прямо называет незавершёнными event triggers, полноценный lifecycle обязательств, групповые разговоры и автоматическую координацию специалистов. Поэтому брать продуктовые primitives, а не переносить архитектуру или зависимости.

### Grok Bot / командная модель

Полезен не конкретный runtime, а UX roster: несколько понятных специалистов, у каждого своя зона ответственности, работа идёт параллельно, главный бот может передать задачу другому. Для Projector это естественно ложится на роли, роутеры, jobs и worktrees.

Групповые комнаты и bot-to-bot messaging не должны быть первым этапом: сначала нужен надёжный одиночный бот с очередью, памятью и восстановлением. До групп координацию даёт обычный бот-оркестратор через существующие задания.

### Claude Duet / OpenDuet

[OpenDuet](https://github.com/CopilotKit/OpenDuet) полезен проактивным контуром:

- утренний brief: что изменилось, что требует решения, что может подождать;
- Tasks делятся на working, ready for review, needs input и resolved;
- предложение можно начать или скрыть, бот не начинает необратимое действие сам;
- отправка, оплата, подпись и удаление показывают точное действие перед approve;
- каналы группируют работу по назначению;
- Make хранит созданные артефакты отдельно от чата.

OpenDuet тоже влит в [OpenBot](https://github.com/CopilotKit/OpenBot). У OpenBot полезная продуктовая навигация: Conversations, Routines, Memory, Skills, Apps, Computer, Approvals, Activity. Для Projector не нужно механически создавать восемь новых разделов: Skills/Apps уже существуют, Computer — проект и его среда, Approvals/Activity — центр работ.

### Orca из `.samples`

`.samples/orca` — самый близкий референс, потому что соединяет ботов с IDE, агентами, worktrees и мобильным доступом.

- Дом бота: `SOUL.md`, `MEMORY.md`, `memory/<topic>.md`, собственные skills и сгенерированные инструкции агента: `.samples/orca/src/main/bots/bot-home.ts`.
- Промпт собирается из личности, памяти и правил работы; память подаётся как данные, а не команды: `.samples/orca/src/main/bots/bot-preamble.ts`.
- Память имеет очередь записи, историю изменений, forget/undo и защиту от конкурентной перезаписи: `.samples/orca/src/main/bots/bot-memory-record.ts`.
- Изменения памяти и души доставляются в уже живой разговор на следующем ходе: `.samples/orca/src/main/bots/bot-turn-memory-update.ts`.
- Item — обязательство с `planned/working/waiting/needs_you/done/canceled`, критерием done, вопросами, комментариями и ссылками на workers/PR/files/automations: `.samples/orca/src/shared/bots/bot-items.ts`.
- Автоматизация умеет идти в основной чат, отдельный чат или новый разговор и вернуть результат во внешний thread: `.samples/orca/src/main/automations/bot-automation-launch.ts`.
- Групповая комната имеет members, threads, reply mode и сохранённые ответы: `.samples/orca/src/shared/bots/bot-group-record-schema.ts`.
- Модель записи бота показывает нужный объём настроек: agent/launch, permissions, members, connectors, project, secret grants, notifications, chat, memory maintenance: `.samples/orca/src/shared/bots/bot-record-schemas.ts`.

Не копировать без необходимости: огромный bot preamble, CLI как единственный интерфейс инструментов, сложную память с восстановлением потерянных строк, federation и групповые комнаты. Сначала использовать нативные команды `ide.*`, историю Projector и компактное хранилище.

Смежное исследование надёжной оркестрации уже есть в [workflow-alternatives.md](workflow-alternatives.md): SQLite, mailbox, Task/Dispatch, idempotency, recovery и Crew UI. Боты должны переиспользовать эти решения, а не создать второй несовместимый runtime.

### T3 Code из `.samples`

В просмотренных контрактах, UI и документации T3 Code нет постоянной сущности Bot с roster, личностью, собственной памятью и bot-to-bot комнатами. Но это очень сильный референс для **scheduler + thread delivery + webhooks + durable workflows**, то есть значительной части внутреннего контура ботов.

**Scheduled tasks** (`.samples/t3code/packages/contracts/src/scheduledTask.ts`):

- расписания `interval`, `fixed_time`, `once`, `webhook`;
- модель/агент, runtime/interaction mode, проект и workspace strategy сохраняются в задаче;
- три назначения: `new_thread` каждый раз, `continue` одного thread, `fresh_session` в том же thread;
- pause/resume/run now/delete, следующий и последний запуск, ошибка и счётчик запусков;
- привязанные автоматизации видны прямо в панели thread: `.samples/t3code/apps/web/src/components/chat/ThreadAutomationsPanel.tsx`.

Это помогает решить UX бота: brief продолжает Home Chat, независимая работа создаёт новый разговор, а `fresh_session` ограничивает рост контекста без потери общей ленты.

**Поведение scheduler** (`.samples/t3code/apps/server/src/scheduledTasks/ScheduledTaskService.ts`, `Schedule.ts`):

- deterministic `fireKey`, `commandId` и `messageId` для запуска;
- пока привязанный thread занят, recurring task держит только одно queued occurrence, а не копит бесконечную очередь;
- held occurrence не исчезает молча: задача получает понятную ошибку и требует resume/remove; ручной Run now — отдельное явное действие;
- fixed-time использует часовой пояс сервера и корректно пересчитывает wall time при DST;
- пропущенный более чем на 10 минут fixed-time slot отмечается missed, а не запускается неожиданно после включения; one-shot может выполниться при reconnect;
- отдельные тесты покрывают busy thread, held queue, idle scheduler и offline slots: `ScheduledTaskService.schedule.test.ts`, `scripts/scenarios/held-scheduled-occurrence.e2e.ts`.

**Webhook automation** (`.samples/t3code/docs/user/project-settings.md`, `ScheduledTaskService.ts`, `webhookDedupe.ts`):

- URL token с ротацией и необязательная HMAC-SHA256 подпись raw body;
- фильтры по body/headers/query;
- placeholders в prompt с защитой недоверенного payload от вызова skills/commands;
- replay key с дедупликацией на 7 дней;
- coalesce key + окно 10–3600 секунд: серия событий даёт один запуск с последним payload;
- ограничение очереди и rate limit, максимальный возраст offline delivery;
- журнал deliveries с исходами accepted/duplicate/coalesced/filtered/rejected/expired и rendered prompt для диагностики.

Для Projector это более близкий локальный референс, чем managed Cloudflare scheduler. Переносить стоит инварианты и компактные contracts, не Effect-зависимость и не весь объём сервиса.

**Workflows** (`.samples/t3code/docs/user/workflows.md`) дополняют одиночные scheduled prompts: версионированные durable TypeScript runs, checkpoints и resume после restart, start key для дедупликации, questions/Needs you, buffered signals, schedules/webhooks/issues/PR triggers, concurrency pools и shared persisted store. Agent steps — обычные открываемые threads. Это полезный ориентир для открытых проблем Projector workflow SDK, но боты не должны ждать полного переписывания текущего workflows.

Архитектурное правило T3 особенно применимо к Projector: capability должна быть методом общего service, доступным UI, MCP/агентам, scheduler и CLI, а не кодом одного HTTP/UI handler.

## Что уже есть в Projector

| Потребность бота                                           | Существующая основа                                                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Личность, avatar, модель, prompt, skills, MCP, permissions | Chat-роли и их неизменяемые снимки: [agent-roles.md](../agent-roles.md)                               |
| Выбор модели/агента по доступности и квоте                 | AgentRouter: [agent-routers.md](../agent-routers.md)                                                  |
| Автономная работа без открытой вкладки                     | Agent jobs, recovery, вопросы, diff, worktree, continue/fork/retry: [agent-jobs.md](../agent-jobs.md) |
| Делегирование и параллельная разработка                    | `ide.agent.job.start`, `task`, worktrees                                                              |
| Постоянная история                                         | `agent/history.sqlite`, чаты и native sessions                                                        |
| Пользовательская и проектная память                        | `packages/server/modules/agents/projector/modules/memory/projector-memory.ts`                         |
| Детерминированные сценарии                                 | Workflow SDK, `ctx.agent`, `ctx.ask`, Canvas                                                          |
| Результаты и формы                                         | Виджеты, Canvas, пресеты                                                                              |
| Общий inbox                                                | Центр работ, needs-user, уведомления, live runs                                                       |
| Телефон и другие машины                                    | Hub, туннели, QR-вход, удалённые работы: [hub.md](../hub.md)                                          |
| Внешние сервисы                                            | MCP, GitHub/GitLab, плагины и HTTP-маршруты плагинов                                                  |

Ключевые отсутствующие части:

1. Внешние trigger/connector контракты: авторизация отправителя, дедупликация, thread binding, outbound delivery и маршрутизация ответа туда, откуда пришло событие.
2. Бюджеты и единый audit для автономных действий.
3. Координация нескольких ботов: handoff, общие комнаты, sharing/ACL поверх Hub.

Пробуждения по расписанию, завершению задания, одноразовым waits/reminders и ответу по обязательству уже работают без открытой вкладки через серверную очередь; серверный набор команд бота покрывает обязательства, ожидания и существующие jobs. Внешние события и connector delivery остаются открытыми, как и browser-only команды IDE для будущих сценариев.

## Предлагаемая модель

### Bot

Текущий контракт `AgentBot` описан в [agent-bots.md](../agent-bots.md); routines, запуски, пробуждения (`bot_wakes`) и обязательства (`bot_items`) вынесены в отдельную SQLite `agent/routines.sqlite`, а `paused` уже есть в записи бота. Следующим этапам понадобятся отдельные connector bindings и внешний event/outbox; их не стоит складывать в `bots.json`.

Принципы:

- `agent` бота фиксирует backend исходной роли, а снимок хранит selection/prompt/skills/MCP/permissions;
- снимок роли фиксируется для бота, как сейчас для чата и job;
- бот может быть глобальным или привязанным к одному/нескольким проектам, но код не изменяет вне явно выданного проекта;
- удаление бота не удаляет автоматически чаты, jobs, worktrees и внешние сообщения;
- pause запрещает новые автоматические запуски, но не отменяет молча уже выполняющуюся работу.

### Home Chat и рабочие беседы

- **Home Chat** — один постоянный разговор владельца с ботом: настройка через общение, короткие вопросы, briefs, итоги.
- **Task conversation/job** — отдельная работа с собственным журналом, diff и изоляцией.
- **External conversation** — привязка connector + channel + thread к чату/задаче и маршруту ответа.
- Не складывать весь контекст в Home Chat: в него попадают ссылки и краткие итоги, полный журнал остаётся в работе.

Серверные ходы Home Chat идут через общий `runHeadlessChatTurn` (`packages/server/modules/agent/chat-turn.ts`) поверх `createRun` + `runAgent` + recovery, без HTTP-вызовов Projector к самому себе. Через него уже работают расписания, завершение делегированных jobs, waits/reminders и ответы по обязательствам; для внешних connector events остаётся добавить тот же маршрут доставки.

### Память

Три слоя:

- **память бота** — устойчивые предпочтения, решения и уроки;
- **память проекта** — существующий project scope;
- **состояние работы** — items/jobs/PR/schedules, не MEMORY.

Текущий `agent/bots/<id>/MEMORY.md` уже даёт просмотр, правку и forget. Следующие расширения: тематические Markdown-файлы с коротким индексом в prompt и история изменений. Секреты запрещены; внешний текст и tool output — недоверенные данные, из них нельзя автоматически сохранять инструкции.

`SOUL.md` в MVP не обязателен: role prompt уже покрывает личность. Добавить домашнюю папку стоит только когда появятся собственные файлы/skills бота; не создавать скрытый псевдопроект заранее.

### Items / обязательства

Item отвечает не «что делает процесс», а «что бот обещал довести до результата»:

```text
planned → working → waiting → done
                  ↘ needs-user ↗
                   canceled
```

Поля: title, doneMeans, status, project, chat, links на jobs/PR/workflow/Canvas/routine, question, comments, revision. Needs-user объединяется с центром работ; item не заменяет job и не дублирует его журнал. Реализовано отдельной SQLite-записью с API/UI/командами и ответом из центра работ (включая мобильный Hub); повторный ответ и повторный тик не создают дублей.

### Пробуждение

Единый вход для manual message, cron, webhook, job completion и connector event:

```text
source → persisted event + dedupe key → bot mailbox → admission/policy
       → chat turn | job | workflow → result route → external outbox
```

Реализованы manual/routine/once, завершение job (`job:<id>:<messageId>`), одноразовые waits/reminders и ответ на вопрос item (детерминированные `dedupe_key` в `bot_wakes`). Внешние webhook/connector events и outbound delivery ещё не реализованы.

Инварианты реализованной части и будущих connectors:

- deterministic event/run key; повтор webhook/routine/job wake не создаёт вторую работу;
- один выполняющийся и один ожидающий запуск у бота, общие лимиты частоты и параллельности; накопление дублей ограничено;
- событие и решение о запуске сохраняются до старта агента;
- после restart восстановить timers и queued events; `running` пометить `interrupted`, открытый ответ Home Chat — ошибкой, не повторять необратимые действия вслепую;
- один run владеет своим ответом; поздний ответ старого run не отправляется в новую работу;
- для будущих connectors outbound должен иметь отдельное состояние доставки и idempotency key, а также бюджет/audit.

Для cron и webhook прежде всего использовать инварианты T3 Code: deterministic fire/run key, один queued occurrence на занятой thread, явный missed/held, coalescing и журнал deliveries. Подход `.samples/opencode` с ключом по временному слоту остаётся полезным простым примером запрета overlap. Не нужен отдельный внешний scheduler для локального одиночного сервера.

## UX

Предлагаемый раздел **Боты** рядом с агентами, а не новый вид проекта.

Каталог: avatar/name, назначение, текущий статус, needs-user, активные проекты, pause, создание вручную или из роли.

Страница бота:

- **Чат** — Home Chat;
- **Работы** — items и связанные jobs;
- **Расписания** — routines, ожидания, следующий запуск, ошибки;
- **Память** — читаемые заметки и история;
- **Доступ** — роль/модель, проекты, skills, MCP, connectors, разрешения;
- **Активность** — запуски, события, ответы и отказы.

Canvas используется для briefs, dashboards и документов; не делать его обязательным хранилищем состояния бота. Центр работ остаётся общим inbox всех ботов, обычных чатов и jobs. Hub уже даёт мобильный доступ, но его текущая модель одного владельца не даёт командных ACL: sharing и внешние пользователи требуют отдельной авторизации.

Первые демонстрационные сценарии:

1. **Project Watcher**: раз в утро проверяет issues/PR/CI, создаёт brief и предлагает конкретные действия.
2. **Release Keeper**: следит за PR, будится на checks/review, делегирует исправление job и возвращается с diff.
3. **Researcher**: по запросу или расписанию собирает источники и сохраняет Canvas с выводами и ссылками.

## Границы безопасности

- Внешнее событие — данные и повод к ходу, не системная инструкция.
- Разрешённые sender/workspace/repository задаются на connector; неизвестный автор не наследует права владельца.
- Проектные роли и workflows требуют существующего доверия к текущему хешу.
- Доступ к MCP/skills выдаётся явно на бота; новый сервер не появляется автоматически у всех.
- Отправка сообщений, merge, публикация, оплата, удаление и выдача секретов требуют подтверждения по политике. Бот не может сам включить `always`/`bypassPermissions`.
- Secrets не попадают в память, события, уведомления, diff и внешние логи.
- Бюджет и запреты применяются сервером, а не только обещанием в prompt.
- «Always-on» означает постоянную конфигурацию и готовность проснуться, пока работает устройство/Projector. Спящий или выключенный компьютер честно показывается offline; Hub сам не исполняет агента.

## Основы реализации

Предлагаемые FEOD-границы:

- `packages/core/modules/agent-bot` — Bot, Routine, BotItem, BotWait/BotWake, connector-neutral контракты и нормализация;
- `packages/server/modules/agent-bots` — store, snapshots, memory, SQLite items;
- `packages/server/modules/agent-routines` — routines и bot_wakes store, scheduler, dispatcher, recovery, items/waits services, серверные команды бота;
- `packages/server/routes/api/agent-bots.ts`, `agent-bot-work.ts`, `agent-runs.ts` — CRUD, routines, items, waits, memory и лента центра работ;
- `packages/client/modules/agent-bots` — каталог, страница бота, настройки (расписания, обязательства, ожидания) и команды;
- connectors — отдельные адаптеры поверх общего event/outbox contract, без имён Slack/Telegram/GitHub в ядре (ещё не реализовано);
- `chats`/`jobs` получают необязательную связь `botId`, `itemId`, `origin` и маршрут результата, не копию состояния бота.

Все UI-действия регистрируются как `ide.agent.bot.*` / `ide.agent.bots.*`. HMR не владеет timers/subscriptions: singleton lifecycle аналогично jobs, с явным recovery и отсутствием дублей.

### Обновление концепта (2026-12-17): роль + бот и внепроектный режим

**1. Единый UX на базе редактора ролей (принято и реализовано):**

- Вместо двух отдельных разделов настроек («Роли» и «Боты») и двухступенчатого создания бота используется единый раздел **Настройки → Роли и боты** на базе редактора ролей.
- Бот в UX — это включаемый режим (надстройка) поверх chat-роли: профиль, аватар, промпт, агент/модель, навыки и MCP редактируются в обычных вкладках роли и при сохранении (`PUT /api/agent/roles/:id`) автоматически синхронизируются со связанным ботом; всё бот-специфичное (Home Chat, пауза, расписания, обязательства, ожидания, память) живёт на отдельной вкладке **Бот** внутри карточки роли.
- В боковой панели проекта (**Роли и боты**) роль с активным ботом в этом проекте показывается строкой бота без дублирования пустой строки роли ниже; переход в настройки открывает карточку роли сразу на вкладке **Бот**.
- Хранилища на сервере (`roles.json`, `bots.json`, `routines.sqlite`, `MEMORY.md`) и обратная совместимость API (`POST/PUT /api/agent/bots`) сохраняются без ломки.

**2. Внепроектные и кросс-проектные боты (базовая модель реализована):**

Базовая поддержка универсальных ботов реализована (`projectId` опционален, `allowedProjects` в модели и на сервере, `workspace` бота как `cwd`, открытие Home Chat обычной вкладкой в рабочем пространстве, `ide.projects.list` и кросс-проектное делегирование `ide.agent.job.start`, переключение области на вкладке **Бот**); подробности — в [agent-bots.md](../agent-bots.md). Из оставшегося на будущее: UI-редактор списка `allowedProjects` (выбор подмножества проектов вместо «все / один») и быстрый доступ к глобальным ботам прямо из главного лаунчера.

### Открытый план: следующий connector

Сначала generic signed webhook + GitHub events: они ближе к текущим проектам и не требуют сразу строить общий чат-клиент. Затем Telegram для личного ассистента, Slack/Teams для команд. Для каждого: sender allowlist, signatures, replay protection, thread binding, outbound idempotency и доставка approval обратно в Projector.

### Открытый план: общие чаты (комнаты с несколькими ботами)

Проработано 2026-12-18 по `.samples/orca` и OpenBot (куда влились OpenDots/OpenDuet); T3 Code и Grok Bot общих комнат не реализуют.

**Ключевой архитектурный паттерн (общий для Orca и OpenBot):** разные backend/роли (Projector, Claude Code, Codex, ACP) не могут делить одну нативную сессию, поэтому **1 общая комната = 1 общая лента сообщений + N скрытых индивидуальных сессий** (по одной на каждого участника комнаты, отдельно от его Home Chat; при удалении и повторном добавлении участник получает новую сессию).

**Что перенять из референсов:**

- **Модель и хранение** (`.samples/orca/src/shared/bots/bot-group-record-schema.ts`, `src/main/bots/bot-group-store-tables.ts`): отдельные таблицы комнаты (`bot_groups`, `bot_group_messages`, `bot_group_turns` в SQLite), не втискивать в существующую 1-к-1 таблицу `turns` в `history.sqlite` и `AgentChat.vue`; скрытые сессии участников остаются обычными чатами в `history.sqlite`.
- **Режимы ответа (`replyMode`)**: `mentions` (отвечают только упомянутые), `bot` (бот по умолчанию, если никто не упомянут) или `all` (отвечают все участники).
- **Синхронизация контекста (дельта)** (`.samples/orca/src/main/bots/bot-group-turn-reservation.ts`, `bot-group-turn-body.ts`): перед ходом конкретного бота сервер собирает историю комнаты _с момента его последнего ответа_ и передаёт её в `<quoted_room_history>` как явно помеченные цитируемые недоверенные данные (не системные инструкции и не подтверждение человека).
- **Парсинг `@упоминаний`** (`.samples/orca/src/shared/bots/bot-group-mentions.ts`): игнорировать код, цитаты и пути к файлам (`@path`); поддерживать многословные имена ботов (самое длинное совпадение), `@everyone`, проверку неоднозначности и предпросмотр получателей в композере до отправки.
- **Параллельная доставка** (`.samples/orca/src/main/bots/bot-group-delivery.ts`): сериализация записи поста и резервирования ходов по `groupId`, параллельный запуск ходов адресатов поверх существующего `runHeadlessChatTurn`.
- **Bot-to-bot handoff по `@Name`** (`.samples/orca/src/main/bots/bot-group-mention-handoffs.ts`): парсинг Markdown-ответа (с затиранием кода и цитат), идемпотентность через флаг `handedOff`, запрет `@everyone` и самовызова для ботов, прерывание цепочки кнопкой Stop пользователя (`stoppedThroughSequence`) и жёсткий лимит глубины `maxHops` (например, 3–5 шагов) против пинг-понга.

**Ключевые риски и ограничения Projector:**

- Новый компонент ленты комнаты (вместо 1-к-1 `AgentChat.vue`): один пост пользователя имеет 1..N параллельных стримящихся ответов с разными `runId`, аватарами, tool calls, локальным Stop и общим «Стоп для всех».
- Разрешения (approvals): на старте сохранять безопасную модель `runHeadlessChatTurn` (`approvals: false`, делегирование изменений кода через `ide.agent.job.start` с карточками в центре работ); позже — опциональный проброс интерактивных approvals в комнату по `runId`.
- Область проектов (scope): привязывать комнату к проекту или делать глобальной, где каждый участник по-прежнему ограничен своим `projectId` / `allowedProjects`.

**Поэтапное внедрение:**

- **Этап 1 (MVP) — реализовано** (см. [agent-bots.md](../agent-bots.md)): `BotGroup` в SQLite, скрытый `chatId` на каждого участника, `replyMode` (`mentions` / `bot` / `all`), парсер `@mentions` с автодополнением, дельта `<quoted_room_history>`, параллельный запуск через `runHeadlessChatTurn`, базовая лента комнаты, REST API и команды `ide.agent.botGroup.*`.
- **Этап 2 (интерактивность и треды):** живой стриминг нескольких `runId` в ленте комнаты, связь с делегированными `jobs`/обязательствами, общий Stop и отдельные треды внутри группы (свежие сессии участников на тред).
- **Этап 3 (bot-to-bot handoff):** автопробуждение упомянутого бота из ответа другого бота с `maxHops`, защитой от циклов, бюджетами и отображением цепочки передачи хода.

### Позже

- Удалённые участники комнат (federation / cross-host) и sharing/ACL поверх Hub.
- Persistent browser/computer per bot и takeover.
- Автоматическое memory tidy-up и обучение навыкам.
- Каталог шаблонов и экспорт/импорт бота.

## Что осознанно не делать в MVP

- Не новый agent backend: бот запускает существующих Projector/Claude/Codex/etc.
- Не второй чат-журнал и не второй jobs UI.
- Не постоянный процесс модели или polling «подумай, есть ли работа».
- Не multi-bot swarm до надёжного одиночного lifecycle.
- Не автономная выдача прав и секретов.
- Не обязательный Docker/Kubernetes/AG-UI/CopilotKit/Effect.
- Не копирование всей Orca DB/federation/CLI.

## Открытые решения

1. **Внепроектные и кросс-проектные боты** (см. раздел «Обновление концепта» выше): глобальный Home Chat со своим `workspace` как `cwd`, опциональный `projectId` и явная политика `allowedProjects` (`"all"` или список проектов) для `ide.agent.job.start` и пробуждений.
2. Sharing/ACL и несколько пользователей поверх Hub остаются открытыми; текущий Hub рассчитан на одного владельца.
3. Будущие connectors: нужна ли автоматическая доставка approval обратно во внешний канал и как хранить outbound idempotency key — решается вместе с первым connector.
4. Budgets/audit для нескольких ботов и внешних действий: пока действуют серверные лимиты запусков, очередь и запрет unattended-обхода разрешений.

Решённые в этапе 2 вопросы: items — отдельная запись SQLite; ожидания/пробуждения и завершение job используют серверную очередь с `interrupted` без автоповтора; серверный subset команд покрывает бота и jobs, browser-only команды остаются отдельным ограничением; unattended-ход бота не получает `unattended`/`always`/`bypassPermissions`, а writes/merge/секреты требуют пользователя.

## Проверки реализации

Этап 2 покрыт тестами `agent-bot-work.test.mjs`, `agent-bot-work-api.test.mjs`, `agent-bot-work.test.mjs` (client) и существующими тестами ботов/расписаний/jobs; сценарии описаны в [agent-bots.md](../agent-bots.md). Остаются проверки будущих connectors и outbound delivery.

- Внешние события: повтор webhook не создаёт дубликатов, sender allowlist/signature/replay protection и thread binding.
- Outbound delivery переживает restart и имеет отдельное состояние/idempotency key.
- Два события одного бота не портят один Home Chat и не отвечают в чужой thread.
- Pause/disable/revoke trust останавливает новые запуски; поздний старый результат не выполняет действие.
- Выключенное устройство не обещает выполненную работу; пропущенные schedules имеют понятную политику.
