# Роутеры агентов (`AgentRouter`)

Роутеры — отдельный переиспользуемый слой маршрутизации между задачей и исполнителем (моделью или агентом). Они не привязаны к одному бэкенду: один и тот же роутер может выбирать между моделями Projector (`qwen`, `openrouter`, `deepseek`, …) и внешними агентами (`claude-code`, `codex`, `opencode` и др.), а затем подключаться к ролям (например, «Ревьюер»), обычным чатам и шагам `ctx.agent` в workflows.

## Как работает выбор

Выбор выполняется детерминированно за миллисекунды без дополнительного вызова LLM:

1. **Анализ задачи (`analyzeTaskSignals`)** — оценка объёма контекста (сообщение + история в символах и ориентировочных токенах), наличие изображений и файлов, детерминированная оценка сложности (`low | medium | high`) и матчинг декларативных правил `when`.
2. **Проверка доступности кандидатов** — для любого агента проверяется регистрация и готовность (`isAgentBackend` / `assertAgentRunnable`); для кандидатов `projector` провайдер и модель разрешаются строго (`strict: true`, без скрытого отката на активного провайдера) вместе с паспортом модели (`contextTokens`, `capabilities`, `price`).
3. **Учёт ограничений и телеметрии** — проверяется in-memory `cooldown` после `usage_limit` (429 / plan limit / 402), жёсткие правила (`require: true`), пороги остатка квоты (`minRemainingPercent`, включая `credits` Token Plan) и денежного баланса (`minBalance`).
4. **Ранжирование по стратегии**:
   - `smart` — сопоставляет сложность задачи с уровнем кандидата (`fast` / `balanced` / `deep`), учитывает правила `when → prefer`, вместимость контекста, `vision` при вложенных изображениях и остаток квоты;
   - `priority` — строгий порядок кандидатов + правила + отсечка недоступных/cooldown;
   - `cheapest` — минимальная ориентировочная стоимость среди подходящих моделей;
   - `quota` — наибольший остаток квоты / баланса.
5. **Безопасный failover (Projector)** — при ошибке до первого видимого вывода (`text`, `reasoning` или `tool-call`) `streamProjectorAnswer` переключается на следующего кандидата, включая не-retryable `usage_limit`, и сразу ставит исчерпанного кандидата в `cooldown`.

## Хранение и API

- Файл настроек: `$XDG_DATA_HOME/projector/agent/routers.json`.
- REST API:
  - `GET /api/agent/routers` — список роутеров;
  - `POST /api/agent/routers` — создать роутер;
  - `PUT /api/agent/routers/:id` — обновить роутер;
  - `DELETE /api/agent/routers/:id` — удалить роутер;
  - `POST /api/agent/routers/preview` и `POST /api/agent/routers/:id/preview` — dry-run проверка на тестовой задаче.
- Команды IDE: `ide.agent.routers.list`, `ide.agent.routers.save`, `ide.agent.routers.delete`, `ide.agent.routers.preview`.

## Связь с ролями и workflows

- В chat-роли задаётся `routerId` (вкладка **«Агент и модель»** в Настройках → «Роли агентов»): роль описывает _кто это и что делает_ (промпт, навыки, MCP), а роутер выбирает _кем и на какой модели_ выполнить задачу.
- В workflow `ctx.agent({ router: "router-...", task: "..." })` или `ctx.agent({ role: "reviewer", task: "..." })` (если у роли привязан `routerId`) автоматически запускает выбранного агента и его `selection`.
- В `POST /api/agent` можно передать `routerId` напрямую или через снимок роли (`role.routerId`).

## Код

- Контракты и нормализация: `packages/core/modules/agent-router`
- Хранилище, эвристики, cooldown, резолвер: `packages/server/modules/agent-routers`
- API: `packages/server/routes/api/agent-routers.ts`
- Настройки и команды: `packages/client/modules/agent-routers`
- Тесты: `packages/server/tests/agent-routers.test.mjs`
