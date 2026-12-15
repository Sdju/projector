# Боты Projector: первичное исследование и концепт

Рабочий документ для проектирования следующих этапов. Собран 2026-12-15 по `.samples/orca`, `.samples/t3code` и открытым реализациям OpenDots/OpenDuet/OpenBot. Ручные боты, Home Chat и память уже реализованы и описаны в [agent-bots.md](../agent-bots.md); здесь остаются proactive runtime, обязательства, connectors и координация.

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
| Пользовательская и проектная память                        | `packages/server/modules/agents/projector/projector-memory.ts`                                        |
| Детерминированные сценарии                                 | Workflow SDK, `ctx.agent`, `ctx.ask`, Canvas                                                          |
| Результаты и формы                                         | Виджеты, Canvas, пресеты                                                                              |
| Общий inbox                                                | Центр работ, needs-user, уведомления, live runs                                                       |
| Телефон и другие машины                                    | Hub, туннели, QR-вход, удалённые работы: [hub.md](../hub.md)                                          |
| Внешние сервисы                                            | MCP, GitHub/GitLab, плагины и HTTP-маршруты плагинов                                                  |

Ключевые отсутствующие части:

1. Серверный запуск основного разговора по событию без открытой страницы.
2. Persistent scheduler/triggers с идемпотентностью и политикой overlap.
3. Mailbox/очередь пробуждений и маршрутизация ответа туда, откуда пришло событие.
4. Обязательства/ожидания, которые переживают отдельный job.
5. Connector contract: авторизация отправителя, дедупликация, thread binding, outbound delivery.
6. Бюджеты и единый audit для автономных действий.

Сейчас jobs не имеют планировщика и триггеров (`docs/agent-jobs.md`), а `ide` MCP требует открытую вкладку проекта (`docs/agent-features.md`). Поэтому бот не должен зависеть от browser bridge для фонового пробуждения.

## Предлагаемая модель

### Bot

Текущий контракт `AgentBot` описан в [agent-bots.md](../agent-bots.md). Следующим этапам понадобятся отдельные Routine, Event, Item и Run; `paused` можно добавить в запись бота при появлении автоматических запусков. Routines, connector bindings, memories, items и runs лучше хранить отдельными записями, а не раздувать `bots.json`.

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

Для серверных ходов Home Chat нужно вынести общий turn service из jobs/chat composition, а не делать HTTP-вызовы Projector к самому себе. Jobs уже показывают нужный способ `createRun` + `runAgent` + recovery: `packages/server/modules/agent/jobs.ts`.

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

Поля: title, doneMeans, status, project, chat, links на jobs/PR/workflow/Canvas/routine, question, comments, revision. Needs-user объединяется с центром работ; item не заменяет job и не дублирует его журнал.

Это следующий шаг после scheduler, но до сложной multi-bot оркестрации. Именно items позволяют боту помнить ожидание CI, ответа человека или повторную проверку без постоянно работающей модели.

### Пробуждение

Единый вход для manual message, cron, webhook, job completion и connector event:

```text
source → persisted event + dedupe key → bot mailbox → admission/policy
       → chat turn | job | workflow → result route → external outbox
```

Минимальные инварианты:

- deterministic event/run key; повтор webhook не создаёт вторую работу;
- per-bot очередь для Home Chat, явная политика `queue | skip | replace` для routine;
- событие и решение о запуске сохраняются до старта агента;
- после restart восстановить timers и pending events; неизвестный итог пометить `interrupted`, не повторять необратимые действия вслепую;
- один run владеет своим ответом; поздний ответ старого run не отправляется в новый thread;
- outbound имеет отдельное состояние доставки и idempotency key;
- ограничения на частоту, параллельность, failures подряд и стоимость.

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

- `packages/core/modules/agent-bot` — Bot, Routine, BotEvent, BotItem, connector-neutral контракты и нормализация;
- `packages/server/modules/agent-bots` — store, snapshots, memory, mailbox, scheduler, dispatcher, recovery;
- `packages/server/routes/api/agent-bots.ts` — CRUD, message/run/pause, routines, items, memory;
- `packages/client/modules/agent-bots` — каталог, страница бота, настройки и команды;
- connectors — отдельные адаптеры поверх общего event/outbox contract, без имён Slack/Telegram/GitHub в ядре;
- `chats`/`jobs` получают необязательную связь `botId`, `origin` и маршрут результата, не копию состояния бота.

Все UI-действия регистрируются как `ide.agent.bot.*` / `ide.agent.bots.*`. HMR не владеет timers/subscriptions: singleton lifecycle аналогично jobs, с явным recovery и отсутствием дублей.

### Этап 1 — proactive MVP

- Persistent routines и ручной `run now`.
- Mailbox, dedupe key, overlap policy, retry/interrupted, pause.
- Простой утренний brief и связь run с чатом/Canvas.
- Лимиты concurrency/failures и записи Activity.

Результат: бот сам публикует один полезный brief после restart без дублей.

### Этап 2 — настоящая работа

- Items + links на jobs/workflows/PR.
- Пробуждение по завершению job и одноразовые waits/reminders.
- Бот-оркестратор делегирует через существующие jobs и проверяет diff.
- Мобильные needs-user через центр работ.

### Этап 3 — первый connector

Сначала generic signed webhook + GitHub events: они ближе к текущим проектам и не требуют сразу строить общий чат-клиент. Затем Telegram для личного ассистента, Slack/Teams для команд. Для каждого: sender allowlist, signatures, replay protection, thread binding, outbound idempotency и доставка approval обратно в Projector.

### Позже

- Bot-to-bot handoff и общие комнаты.
- Sharing/ACL поверх Hub.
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

1. Бот привязан к одному проекту по умолчанию или сразу multi-project? Рекомендация: один primary project, глобальный как отдельный явный режим.
2. Routine всегда идёт в Home Chat или создаёт отдельный run/chat? Рекомендация: Home Chat для коротких briefs, новый job для изменений и длинной работы.
3. Достаточно `interrupted + explicit retry` после crash или нужен автоматический resume? Для внешних побочных эффектов сначала только безопасный explicit retry.
4. Нужны ли Items отдельной сущностью в первой реализации или сначала проекция jobs/routines? Рекомендация: проекция в MVP, отдельная запись при появлении waits и обещаний без активного job.
5. Какой хранилище mailbox/scheduler: отдельная SQLite с WAL или расширение history? Решить по транзакциям и запросам; не смешивать без необходимости пользовательскую историю со служебной очередью.
6. Как серверные боты используют команды IDE, которым сейчас нужна вкладка? Нужен server-safe subset; browser-only команды должны честно ждать/отклоняться, а не блокировать весь бот runtime.
7. Какие действия разрешены unattended по умолчанию? Начать read-only + создание черновиков/изолированных jobs, внешние writes только с approve.

## Проверки будущей реализации

- Restart во время scheduled turn, pending question и outbound delivery.
- Повтор одного webhook/cron slot не создаёт дубликатов.
- Два события одного бота не портят один Home Chat и не отвечают в чужой thread.
- Pause/disable/revoke trust останавливает новые запуски; поздний старый результат не выполняет действие.
- Память конкурентно изменена владельцем и ботом: нет молчаливой потери правки, forget работает.
- Проект A недоступен боту проекта B через FS, jobs, MCP, diff и notifications.
- Needs-user доступен и отвечается через Hub после перезагрузки страницы.
- Выключенное устройство не обещает выполненную работу; пропущенные schedules имеют понятную политику.
