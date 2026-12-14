# Перехват тул-вызовов плагином: что осталось

Рабочий документ: только незакрытые пункты. Контракт плагинов — [plugins](../plugins.md), устройство агентов — [architecture](../architecture.md), роли — [agent-roles](../agent-roles.md), незакрытые пункты плагинов — [plugin-agents](plugin-agents.md).

Реестр и пайплайн `packages/server/modules/agent-guards/` (`registerAgentGuard`, `evaluateAgentGuards`, `api.agents.guards.register`) с приоритетами, `matcher`, fail-closed `onError: "deny"`, монотонными охранниками (`monotonic: true`), очисткой через `PluginScope` и интеграцией в `projector-backend.ts`, ACP `decidePermission` и hosted-раннеры уже работают.

## Что осталось

1. **Миграция встроенных проверок и shell-хуков в единый пайплайн `agent-guards`.**
   - Сейчас встроенные проверки (`guardBash`, `guardCommand`, `guardMemory`, `guardWebFetch`, `guardMcpTool`) и `projector-hooks.ts` (`PreToolUse`/`PostToolUse`/`Stop`, fail-open по коду выхода ≠ 2) живут отдельно от `agent-guards`.
   - Цель — перевести встроенные проверки и адаптер хуков на тот же seam, чтобы встроенная политика, хуки и плагины работали в едином детерминированном порядке с отображением вердикта в «Работе».
   - При необходимости — добавить поддержку `PostToolUse`, `Stop` и переписывания входа (`rewrite`) в том же реестре.

2. **Декларативные правила в манифесте (`contributes.policy`).**
   - Формат правил `{ match: { tool, command?, path? }, action: "allow" | "deny" | "ask", reason? }` с валидацией в `packages/core/modules/plugins` и применением в `agent-guards`.
   - Даёт ревьюируемые правила без серверного кода, покрытые хешем доверия; нужно учесть лимиты, приоритет (`deny > ask > allow`) и обход regex-правил через кавычки/`bash -c`/интерпретаторы.
   - Сценарий «гейт плана» (идея `dsh-jev-planning`, не HTTP Jev): deny write/shell, пока Markdown-артефакт не approved по digest. Сейчас плагин может только `guards.register` в серверном коде и не может дать агенту tools плана без [вклада в ход](plugin-agent-loop.md).

3. **Сервис Судьи по запросу (`judgeAction`).**
   - `judgeAction` (`judge/verdict.ts`) сейчас доступен только внутри сервера; нет HTTP-эндпоинта (`POST /api/agent/judge/verdict` с `accessAllowed`), CLI-команды или API для плагинов/внешних хуков.
   - Внешний judge-сервис в плагин не тащить: если нужен вердикт — штатный Судья Projector.

4. **Предел перехвата для чужих ACP-агентов и unattended-заданий.**
   - Для чужих ACP-агентов перехват возможен только в `session/request_permission`; если агент не спрашивает разрешение (или включён `bypassPermissions` / unattended-задание в `agent/jobs.ts`), принудительного гейта перед его тул-вызовом нет.
   - Нужно решить, как явно показывать это ограничение в UI и как применять `agent-guards` в unattended-заданиях.

## Открытые вопросы

- Разрешать ли плагину `ask` (новый источник карточек подтверждения) или ограничиться `deny`?
- Допустимо ли `allow`-правило в `contributes.policy` или политика плагина может только сужать встроенную?
- Нужна ли перезапись входа (`rewrite`), которой сейчас нет и в shell-хуках?
- Как сообщать в UI, что ACP-агент не запрашивает разрешений и гейта для него нет?
- Гейт для `task` и `side`: у `side` хуки выключены — сохранять ли это для `agent-guards`?
- Новые поля манифеста (`contributes.policy`) добавлять в `apiVersion: 1` или повышать версию контракта?
