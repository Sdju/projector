# Рабочие материалы

Здесь лежат временные документы: дорожные карты, открытые вопросы, варианты решений и планы работ. Это не справочник по проекту и не история.

## Правила

- Документ заводится под конкретную работу и содержит только открытые пункты.
- Текущее устройство не дублируется: ссылайтесь на `docs/architecture.md`, `docs/session-notes.md` и профильные документы.
- Сделанный пункт удаляется. Если результат меняет поведение, он попадает в код, справочную документацию и `CHANGELOG.md`.
- Когда работа закрыта, файл удаляется; пустые файлы не хранятся.
- История остаётся в Git и `CHANGELOG.md`, задачи — в issue/PR.

## Сейчас

- [architecture-unification.md](architecture-unification.md) — унификация параллельных решений в кодовой базе: серверный `defineRoute` и типизированные ошибки, единый клиентский `requestJson` / `useSectionAction`, персистентность и `.projector/*`, раннер агентов и планировщик, TTL-кеши и биллинг провайдеров, WS/polling, удалённые воркспейсы GitHub/GitLab и межпакетные дубли.
- [bots.md](bots.md) — следующие этапы постоянных ботов поверх единого редактора ролей/ботов, Home Chat, памяти, расписаний и обязательств: внепроектные/кросс-проектные боты, внешние connectors, бюджеты/audit и общие чаты с несколькими ботами.
- [canvas.md](canvas.md) — самостоятельные документы и представления, [решение задач через Canvas и Workflow](canvas.md#решение-задач-через-canvas-и-workflow), маршруты агентов, ревью и ответы только через Canvas.
- [review-workflow.md](review-workflow.md) — оставшийся цикл ревью: stage по хунку, diff с базовой веткой, публикация PR/MR, частичное принятие задания и удалённые комментарии/approve.
- [hub-browser-compatibility.md](hub-browser-compatibility.md) — fallback-режим прямого Hub (opaque-origin iframe) после появления локального relay в `0.16.0`, матрица практических проверок и диагностика.
- [workspace-ux.md](workspace-ux.md) — недавние проекты в быстром открытии, история и blame файла, сохранное восстановление окна/вкладок и локальная история файлов.
- [delivery.md](delivery.md) — LAN HTTPS / локальный CA, Web Push, доверенные устройства и отзыв сессий, мобильная видимость PWA и опциональные улучшения npm-поставки.
- [cursor-acp.md](cursor-acp.md) — оставшиеся пункты ACP Cursor: форк и подпись модели; ограничения CLI (`--trust`, Team MCP) описаны в [usage](../usage.md).
- [agent-roadmap.md](agent-roadmap.md) — открытые пункты штатного агента Projector (кэш OpenRouter, расход, расписание, MCP/веб/навыки/хуки, очередь делегирования и проверки Судьи).
- [plugin-agent-loop.md](plugin-agent-loop.md) — граница API v1 (оболочка, не ход): сверка с DSH/Cordis на 2026-12-14, что не порт и какие пробелы ещё решать.
- [plugin-agents.md](plugin-agents.md) — что осталось у агентов-плагинов: `usage.kind: "http"`, пресеты диалектов, перенос OpenCode и Codex и статус «чат без данных» в аналитике.
- [plugin-server-routes.md](plugin-server-routes.md) — маршруты плагинов: вариант A с `contributes.http` и rou3-шаблонами реализован in-process; остались стриминг и helper аутентификации для внешних webhook.
- [plugin-provider-usage.md](plugin-provider-usage.md) — модель временных окон `windows` в `ProviderUsage`, история провайдерских квот в `analytics.sqlite` и адаптеры Zen и Z.AI.
- [plugin-subagent-spawn.md](plugin-subagent-spawn.md) — запуск субагентов из плагина: оркестратор в ядре и опциональный `api.jobs` поверх agent-jobs.
- [plugin-tool-guards.md](plugin-tool-guards.md) — миграция встроенных `guard*` и `projector-hooks` в `agent-guards`, декларативные правила `contributes.policy`, сервис `judgeAction` и ограничение для чужих ACP-агентов.
- [plugin-ui-overlay.md](plugin-ui-overlay.md) — слот `chat.message.actions`, открытые вопросы по overlay/текстовым расширениям чата.
- [plugin-storage-settings.md](plugin-storage-settings.md) — настройки и файлы плагина: `api.storage`, `contributes.settings` и секреты через `vault` уже реализованы; остался возможный `api.files` для изменяемых файлов.
- [plugin-distribution-trust.md](plugin-distribution-trust.md) — первый выпуск/OIDC для `@ai-projector/plugin-api`, относительные картинки в `PluginSourcePreview.vue`, lock/integrity в `deps.ts`, приватные реестры/theme-only доверие и недоработки проектных плагинов.
- [analytics-agent-logs.md](analytics-agent-logs.md) — дедупликация между агентами, читатели терминальных логов, каталог цен, расход фоновых заданий и тесты на обезличенных реальных логах.
- [file-views.md](file-views.md) — что осталось у файловых снимков: произвольные папки, union-дерево, индекс, поиск по снимку и переименования.
- [gitlab-client-roadmap.md](gitlab-client-roadmap.md) — что осталось у GitLab после паритета с GitHub: Snippets, Wiki, несколько инстансов и проверки.
- [npm-release.md](npm-release.md) — проверки выпуска `0.16.0` и первый релиз/OIDC для `@ai-projector/plugin-api` и `@ai-projector/workflow-api`, чистая установка, `projector-install-desktop`, 2FA и сбой правки ролей на Windows.
- [qwencloud-media-integration.md](qwencloud-media-integration.md) — оставшиеся пункты медиа-API и QwenCloud: загрузка локальных файлов (M2), экспорт в проект (M3), OpenAI-шлюз и `api.media.registerAdapter` (M4), очистка/персистентность задач, TTS streaming/длинный ASR и живые проверки аккаунта.
- [dictation.md](dictation.md) — живой прогон провайдеров диктовки, словарь терминов и проверка микрофона в настройках.
- [agent-errors.md](agent-errors.md) — восстановление headless-хода после рестарта сервера и этап 6 (ретраи ACP).
- [workflow-alternatives.md](workflow-alternatives.md) — развитие workflows: лимиты параллелизма, Step/Attempt, идемпотентность, `ask` после рестарта, scheduler/бюджеты и Crew UI.
