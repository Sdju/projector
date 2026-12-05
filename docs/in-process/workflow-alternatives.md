# Workflow: альтернативы и открытые направления

Проверено по локальным исходникам 2026-12-06. Это рабочий список для выбора направления, а не описание стабильного контракта. Реализованные пункты нужно удалять, после закрытия направления — удалить файл.

## Короткий вывод

- **Оставить текущий TypeScript SDK основным** для доверенных пользовательских и проектных сценариев, слотов IDE, Git/FS/shell, LLM, вопросов пользователю и вложенных workflows.
- **Orca — самый полезный референс для развития agent runtime**: Run → Task → Dispatch/Attempt, SQLite, mailbox, права отправителя, повторные запросы, восстановление и Crew UI. Это не замена SDK, а модель надёжной координации живых агентов.
- **DeepSeek Harness — референс для отдельного режима динамических workflows, написанных моделью**: ограниченный JS, `agent`/`parallel`/`pipeline`, лимиты и изолированный процесс. Не смешивать его без необходимости с доверенным файловым SDK.
- **Effect WorkflowEngine рассматривать только при твёрдом требовании durable replay**, durable timers/queues и компенсаций. Цена — новая функциональная модель, схемы сериализации и storage/engine layer; API помечен `unstable`.
- **Cloudflare Workflow в OpenCode — референс планировщика и идемпотентных запусков**, но не кандидат для локального Projector: реализация зависит от управляемой платформы Cloudflare.

## Ограничения текущего решения, влияющие на выбор

Текущий SDK и примеры: [workflow-api/README](../../packages/workflow-api/README.md), [типы контекста](../../packages/workflow-api/modules/api/types.ts), [defineWorkflow](../../packages/workflow-api/modules/api/index.ts). Исполнение: [runner](../../packages/server/modules/workflows/runner.ts), [context](../../packages/server/modules/workflows/context.ts), [DAG/parallel/loop](../../packages/server/modules/workflows/context-dag.ts).

1. **Сохранение истории ещё не означает восстановление выполнения.** `run.json` атомарно перезаписывается, но активные контроллеры и Promise ожидающего ответа живут только в памяти процесса. После перезапуска нельзя продолжить тот же run или ответить на сохранённый `pending`; `resumeFromRunId` создаёт новый запуск. См. [ActiveWorkflowRun и in-memory state](../../packages/server/modules/workflows/runner.ts), [onAsk](../../packages/server/modules/workflows/runner.ts), [store](../../packages/server/modules/workflows/store.ts).
2. **Checkpoint смешан с UI-preview.** При завершении шага в `run.steps[].output` пишется `truncatePreview(result)`; при resume именно это значение попадает в checkpoint. Длинные строки и большие структуры поэтому могут восстановиться уже усечёнными. См. [запись output](../../packages/server/modules/workflows/context.ts), [buildCheckpointMap](../../packages/server/modules/workflows/runner.ts), [лимиты preview](../../packages/server/modules/workflows/context-io.ts).
3. **Resume не связывает checkpoint с версией определения.** Нужно явно решить, что происходит при смене workflow id, hash, порядка автоматически создаваемых шагов, DAG или числа итераций. Сейчас соответствие опирается на step id и порядок сохранённых записей.
4. **Ошибки записи run не попадают в состояние запуска.** Цепочка persist подавляет ошибки записи; при недоступном диске UI может показать завершение, которого нет в истории. См. [persistChain](../../packages/server/modules/workflows/runner.ts).
5. **Нет общего планировщика и бюджета.** `parallel` и `dag` используют `Promise.all`; общего ограничения параллельных agent/LLM-шагов, token/cost/time budget запуска и очереди нет. Есть локальные retry/timeout, cap цикла 100 и глубина вложенных workflows 10.
6. **Доверие — граница безопасности, а не sandbox.** Проектные файлы проверяются по aggregate hash и требуют доверия, FS API ограничивает пути и секретные имена, но сам TS-модуль выполняется в серверном процессе и через `ctx.step`/imports остаётся полноценным кодом Node. См. [trust](../../packages/server/modules/workflows/trust.ts), [dynamic import](../../packages/server/modules/workflows/loader.ts), [FS policy](../../packages/server/modules/workflows/context-io.ts).

## Сравнение альтернатив

| Подход                        | Сильная сторона                                                                            | Главное ограничение для Projector                                                           | Когда выбирать                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Projector SDK**             | Готовая интеграция с IDE, ролями, моделями, agent jobs, вопросами, слотами и графом        | Нет crash recovery, попыток как отдельных сущностей и общего scheduler                      | Основной путь уже сейчас                                         |
| **Orca Orchestration**        | Живые агенты, дurable Run/Task/Dispatch, mailbox, recovery, remote hosts, Crew UI          | Большой runtime с миграциями и legacy compatibility; нет нашего компактного файлового SDK   | Если workflow становится долгоживущей многозадачной оркестрацией |
| **DeepSeek Workflow + PTC**   | Модель пишет fan-out сценарий; процессная изоляция, caps, pipeline, понятный lifecycle     | Нет journaling/resume, сохранённых и вложенных workflows в базовом engine                   | Отдельный model-authored инструмент, не замена SDK               |
| **Effect WorkflowEngine**     | Durable replay, memoized activities, deferreds, clocks, queues, compensation, typed errors | `unstable`, новая Effect-экосистема и обязательная сериализация; нет готовой IDE-интеграции | Только при подтверждённой потребности в durable execution        |
| **OpenCode DataSyncWorkflow** | Managed retries/timeouts, deterministic instance id, защита от overlap                     | Узкий Cloudflare Worker для синхронизации данных                                            | Как образец scheduler/idempotency, не как зависимость            |

## Orca: что именно заслуживает переноса

### Модель состояния и выполнения

- **Run** — objective, домашняя база, привязка координатора и поколение потребителя: [RunRow](../../.samples/orca/src/main/runtime/orchestration/db/orchestration-records.ts), [run-create](../../.samples/orca/src/main/runtime/orchestration/db/runs/run-create.ts).
- **Task** — `spec`, `deps`, `parent`, `pending/ready/dispatched/completed/failed/blocked`, результат. Зависимости проверяются внутри одного Run; готовые зависимые задачи переводятся в `ready` в транзакции завершения: [task-store](../../.samples/orca/src/main/runtime/orchestration/db/tasks/task-store.ts).
- **Dispatch — отдельная попытка выполнения Task.** Есть `retry_of_dispatch_id`, создатель, назначенный agent/session, heartbeat, failure count, поколение потребителя и причина завершения. Это точнее нашего перезаписываемого `WorkflowStepRecord`: [DispatchContextRow](../../.samples/orca/src/main/runtime/orchestration/db/orchestration-records.ts).
- **WorkerDispatch** отдельно хранит физический запуск: `starting/ready/start_unknown/stopping/stop_unknown/...`, runtime epoch, worktree, параметры запуска, residual resources. Это разделяет логическую задачу и процесс агента.
- **Транзакционный старт.** Создание Task, Dispatch, WorkerDispatch, mutation receipt и переход Task в `dispatched` происходят в одной `BEGIN IMMEDIATE` транзакции: [worker-dispatch-start](../../.samples/orca/src/main/runtime/orchestration/db/worker-dispatch/worker-dispatch-start.ts).
- **SQLite с WAL**, миграции, индексы и восстановление settled dispatches при открытии базы: [orchestration-db](../../.samples/orca/src/main/runtime/orchestration/db/orchestration-db.ts).

### Mailbox, права и идемпотентность

- Типы сообщений: `worker_done`, `escalation`, `decision_gate`, `question`, `heartbeat`, `handoff`, `merge_ready`; есть приоритет, thread, sequence, delivery и поколение потребителя.
- Завершение принимается только от текущего назначенного pane/handle и только с совпадающими `taskId + dispatchId`; поздний отчёт старой попытки не меняет новую: [lifecycle-reconciliation](../../.samples/orca/src/main/runtime/orchestration/workers/lifecycle/lifecycle-reconciliation.ts).
- Повтор изменяющего RPC имеет `request_id + payload_hash + caller_fingerprint`; повтор с другим payload отклоняется, а не создаёт второго работника. Это полезнее защиты только на уровне UI.
- CLI позволяет создавать/продолжать Run, строить Task graph, запускать и останавливать workers, отправлять почту и безопасно повторять неизвестный результат запроса: [CLI contracts](../../.samples/orca/src/cli/specs/orchestration.ts).

### Recovery и удалённые агенты

- При потере worker terminal отдельно закрываются Dispatch, Worker и связанные вопросы; Task либо снова становится `ready`, либо попадает в circuit breaker: [worker-terminal-recovery](../../.samples/orca/src/main/runtime/orchestration/db/worker-dispatch/worker-terminal-recovery.ts).
- Mailbox хранит стадию доставки до подтверждения. Crash-тест закрывает базу после принятия Enter и проверяет, что restart не отправляет его повторно: [mailbox crash recovery](../../.samples/orca/src/main/runtime/orchestration/mailbox/terminal-pointer/orchestration-mailbox-crash-recovery.spec.ts).
- В записях есть federation relay, sequence/ack, remote runtime epoch, depth и remote placement. Это нужно только при появлении реального сценария агентов на нескольких машинах; переносить заранее не следует.

### UI вместо одного графа

- Crew-проекция делит связи на `managedBy`, `managing`, `talkingWith`; строка содержит роль, задачу, состояние, последнее сообщение, pending question, approvals и адрес для ответа: [контракт Crew](../../.samples/orca/src/shared/orchestration/orchestration-crew.ts), [построение snapshot](../../.samples/orca/src/main/runtime/orchestration/crew/crew-party-snapshot.ts).
- Это хороший ориентир для режима **«люди и агенты»**, дополняющего наш граф нод: наш graph лучше показывает причинную структуру вычисления, Crew лучше — кому писать, кто кем управляет и где нужно вмешаться.

### Что не копировать напрямую

- Старый `Coordinator` — polling loop с `maxConcurrent = 4`, обработкой сообщений и готовых DAG-задач: [Coordinator](../../.samples/orca/src/main/runtime/orchestration/coordinator/coordinator.ts). В нём `decompose()` ещё не реализован и требует заранее созданных задач; тесты используют `run_legacy_local`. Поэтому брать стоит инварианты и модель данных, а не весь coordinator/legacy compatibility слой.
- Современный `Run` сам по себе ничего не планирует: CLI прямо указывает, что размещение делает `worker-start`. Для Projector нужен отдельный выбор: deterministic scheduler движка, agent-coordinator через инструменты или оба режима.

## DeepSeek Harness: динамические workflows и Ralph

- Workflow — JS body с top-level await и JSON-результатом; hooks: `agent`, `parallel`, `pipeline`, `phase`, `log`: [контракт](../../.samples/deepseek-harness/packages/workflow/workflow/README.md).
- `pipeline(items, ...stages)` не ставит барьер между стадиями: элемент идёт дальше независимо. Это полезное дополнение к нашему `dag` для потоковой обработки большого набора: [runtime](../../.samples/deepseek-harness/packages/workflow/workflow-ptc/src/runtime.ts).
- PTC запускает сценарий в отдельном Node process под file policy; есть `maxConcurrentAgents`, `maxTotalAgents = 1000`, `maxItemsPerCall = 4096`, timeout начальной синхронной части. VM сама по себе не считается security boundary, сеть file policy не ограничивает: [PTC engine](../../.samples/deepseek-harness/packages/workflow/workflow-ptc/README.md).
- Engine не журналирует и не восстанавливает runs, не имеет saved/nested workflows. Background и live output добавляет отдельный tool через job registry, поэтому ограничение «foreground only» из README engine нельзя переносить на весь tool: [model-facing tool](../../.samples/deepseek-harness/packages/workflow/tool-workflow/README.md).
- **Ralph** — не общий workflow, а фиксированный цикл свежих агентов с ограниченным structured handoff и workspace как долговременной памятью. Completion лишь заявляется worker и независимо не проверяется: [Ralph](../../.samples/deepseek-harness/packages/experimental/tool-ralph/README.md). Для нашего `ctx.loop` полезны опциональный fresh-agent режим и схема handoff, но не самодекларируемый критерий завершения.

## Effect: durable execution без самодельного replay

- `Workflow` типизирует payload/success/error, имеет idempotency key, execute/discard/poll/interrupt/resume и compensation: [Workflow](../../.samples/t3code/.repos/effect/packages/effect/src/workflow/Workflow.ts).
- `Activity` сохраняет только завершённые результаты и повторяет их при replay. Побочные эффекты до suspension могут повториться, поэтому idempotency остаётся обязанностью автора: [Activity](../../.samples/t3code/.repos/effect/packages/effect/src/workflow/Activity.ts).
- Есть durable deferreds, clocks, queues и cluster storage. `layerMemory` пригоден для разработки, но не даёт durability; production-путь требует корректного storage/engine: [WorkflowEngine](../../.samples/t3code/.repos/effect/packages/effect/src/workflow/WorkflowEngine.ts), [ClusterWorkflowEngine](../../.samples/t3code/.repos/effect/packages/effect/src/cluster/ClusterWorkflowEngine.ts).
- В текущем Projector `effect` не является зависимостью. До эксперимента нужен adapter spike: сохранить наш `defineWorkflow(ctx)` или честно признать новый authoring API, проверить dynamic registration пользовательских файлов, `ask`, вложенные runs, отмену agent jobs и проекцию в текущий UI.

## OpenCode: managed Cloudflare Workflow

- `DataSyncWorkflow` использует `step.do` с timeout 30 минут, двумя retry и exponential backoff; периоды выполняются последовательно, чтобы ограничить память: [workflow](../../.samples/opencode/packages/data/server/src/workflow.ts).
- Deterministic instance id по cron slot, обработка `already_exists` и запрет overlap с ещё активным предыдущим запуском решают at-least-once delivery: [schedule](../../.samples/opencode/packages/data/server/src/schedule.ts), [cron](../../.samples/opencode/packages/data/server/src/cron.ts).
- Для Projector полезны deterministic request/run key и политика overlap. Сама Cloudflare-привязка не переносится в локальный сервер.

## Приоритетные открытые пункты

### P0 — корректность текущего SDK

- [ ] Разделить **полный checkpoint value** и **ограниченный UI preview**; не использовать усечённый output для resume.
- [ ] Определить состояние активных runs после рестарта: `interrupted` + ручной restart, автоматический replay либо явно задокументированное завершение. Не оставлять вечный `running/needs-user`.
- [ ] Связать resume с `workflowId`, hash/version определения и стабильными step ids; описать правила для изменённых DAG/loop/parallel.
- [ ] Перестать молча подавлять ошибки сохранения: показать degradation и проверить финальную запись перед `done`.
- [ ] Добавить run-wide ограничения concurrency, агрегированные token/cost/time budgets и отмену всей ветки при terminal failure по выбранной политике.

### P1 — модель выполнения и массовый fan-out

- [ ] Ввести внутреннюю пару **Step/Attempt** (или Task/Dispatch): результат логической ноды отдельно, попытки с ошибками и timestamps отдельно. Не ломать публичный `WorkflowContext` ради этого.
- [ ] Добавить request id/idempotency для старта, ответа на вопрос, stop/resume и повторного dispatch; проверять payload повторного запроса.
- [ ] Сделать сохранённый `ask` возобновляемым после restart; ответ должен быть транзакционно связан с конкретным pending step/attempt.
- [ ] Добавить `pipeline` без глобального барьера и structured output schema для LLM/agent steps, если массовые сценарии подтверждены.
- [ ] Решить хранилище по измеренным требованиям: сначала append-only journal + полные checkpoints поверх текущих файлов; SQLite рассматривать при необходимости транзакций, запросов, очередей и миграций, а не только ради моды.

### P2 — отдельные режимы, не раздувание базового SDK

- [ ] Если модель должна сама создавать оркестрацию, сделать отдельный model-authored workflow tool с caps, structured results и явной политикой доверия/sandbox по образцу DeepSeek. Не давать недоверенному скрипту текущий `ctx.step` в серверном процессе.
- [ ] Если агентам нужны двусторонние сообщения и ручное управление, добавить mailbox/Crew-проекцию поверх Step/Attempt, не заменяя причинный DAG граф.
- [ ] Durable clocks/queues, compensation и Effect spike начинать только после появления сценариев часового ожидания, внешних callbacks и транзакционных побочных эффектов.
- [ ] Federation/remote workers не проектировать до появления реального multi-host сценария.

## Открытые решения

1. Нужен ли именно **автоматический resume после `SIGKILL`** или достаточно честного `interrupted` и безопасного нового запуска?
2. Workflow остаётся прежде всего **детерминированным кодом проекта** или становится инструментом, которым модель строит команды агентов на лету?
3. Какой результат важнее продукту: типизированный финальный JSON, изменения в worktree или продолжающийся диалог с агентами?
4. Нужен ли scheduler внутри движка, agent-coordinator с ограниченным набором команд или оба варианта?
5. Какие значения разрешено сохранять в полном checkpoint, как ограничить размер/секреты и где хранить большие артефакты?
6. Какая политика отмены нужна DAG: fail-fast, дождаться уже запущенные ветви, continue-independent или выбор на уровне запуска?

## Обязательные проверки для выбранного направления

- `SIGKILL`/restart на шаге LLM, agent, shell, внутри DAG/loop и во время `ask`; состояние после повторного открытия UI.
- Большой и глубокий output проходит через checkpoint без усечения; preview остаётся ограниченным.
- Повтор HTTP/RPC с тем же request id не создаёт второй run/agent; тот же id с другим payload отклоняется.
- Поздний ответ старой Attempt не завершает новую попытку и не снимает чужой pending question.
- Изменение hash/структуры workflow перед resume даёт предсказуемый отказ или миграцию, а не подстановку чужого результата.
- Лимит concurrency соблюдается при вложенных DAG и дочерних workflows; stop отменяет ожидание и дочерние процессы.
- Для Crew/mailbox: доставка и ack переживают restart, повторное подключение и смену активной Attempt.
