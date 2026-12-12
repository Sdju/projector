# Рабочие материалы

Здесь лежат временные документы: дорожные карты, открытые вопросы, варианты решений и планы работ. Это не справочник по проекту и не история.

## Правила

- Документ заводится под конкретную работу и содержит только открытые пункты.
- Текущее устройство не дублируется: ссылайтесь на `docs/architecture.md`, `docs/session-notes.md` и профильные документы.
- Сделанный пункт удаляется. Если результат меняет поведение, он попадает в код, справочную документацию и `CHANGELOG.md`.
- Когда работа закрыта, файл удаляется; пустые файлы не хранятся.
- История остаётся в Git и `CHANGELOG.md`, задачи — в issue/PR.

## Сейчас

- [canvas.md](canvas.md) — самостоятельные документы, представления, взаимодействие с агентами и workflow.

- [review-workflow.md](review-workflow.md) — цикл ревью изменений: замечания к diff, stage по хунку, commit и push, частичное принятие работы задания, удалённые комментарии и approve.
- [hub-browser-compatibility.md](hub-browser-compatibility.md) — совместимость псевдобраузера Hub: хранилища opaque origin, WebSocket, динамические URL, аутентификация и живые проверки сайтов.
- [workspace-ux.md](workspace-ux.md) — навигация и сохранность рабочего места: быстрое открытие, история и blame файла, поиск в терминале, внешний редактор, восстановление окна и локальная история.
- [delivery.md](delivery.md) — npm как единственный канал: проверка registry, предложение обновиться, HTTPS/QR для LAN и телефон.
- [cursor-acp.md](cursor-acp.md) — оставшиеся пункты ACP Cursor: форк и подпись модели; ограничения CLI (`--trust`, Team MCP) описаны в [usage](../usage.md).
- [agent-roadmap.md](agent-roadmap.md) — открытые пункты штатного агента Projector и проверки Судьи в браузере.
- [plugin-agents.md](plugin-agents.md) — что осталось у агентов-плагинов: тест выключения/rejoin, перенос OpenCode/Cursor/Codex, пресеты диалектов и статус «чат без данных» в аналитике (in-process доверенный runtime).
- [plugin-concept/concept.md](plugin-concept/concept.md) — открытые пункты концепта в выбранной in-process модели (seams без DI-контейнера и без песочницы): тема редактора, UI-контракт чата, общие seams и поставка.
- [plugin-server-routes.md](plugin-server-routes.md) — маршруты плагинов: вариант A с `contributes.http` и rou3-шаблонами реализован in-process; остались стриминг и helper аутентификации для внешних webhook.
- [plugin-provider-usage.md](plugin-provider-usage.md) — расход и квоты провайдеров из плагина: `api.providers.registerUsageResolver` на общем `usage-registry.ts`, кэш/нормализация и адаптеры Zen и Z.AI.
- [plugin-subagent-spawn.md](plugin-subagent-spawn.md) — запуск субагентов из плагина: `selection`/`model` в `ide.agent.job.start`, оркестратор в ядре и опциональный `api.jobs` поверх agent-jobs.
- [plugin-tool-guards.md](plugin-tool-guards.md) — перехват тул-вызовов: `api.agents.guards` с монотонными fail-closed охранниками реализован; остались hosted-процессы, миграция встроенных `guard*`, декларативные правила и предел для чужих ACP-агентов.
- [plugin-ui-overlay.md](plugin-ui-overlay.md) — overlay и хуки чата для browser-плагинов: `shell.overlay`, стабильные `data-*`, подписка на сообщения и `api.has(feature)` вместо `MutationObserver`.
- [plugin-storage-settings.md](plugin-storage-settings.md) — настройки и файлы плагина: `api.storage`, `contributes.settings` и секреты через `vault` уже реализованы; остался возможный `api.files` для изменяемых файлов.
- [plugin-distribution-trust.md](plugin-distribution-trust.md) — поставка, доверие и проектные плагины: публикация `plugin-api`, транзакционные обновления с откатом, статический `catalog.json`, `blocked`-список, перенос доверия, lock/integrity в `deps.ts`, а также очистка `api.storage`, `rebuild` и карточка `.projector/plugins`.
- [analytics-agent-logs.md](analytics-agent-logs.md) — расход по нативным журналам Codex, OpenCode, Kimi и Cursor: читатели журналов, нормализация, дедупликация, цена и покрытие.
- [file-views.md](file-views.md) — что осталось у файловых снимков: произвольные папки, union-дерево, индекс, поиск по снимку и переименования.
- [gitlab-client-roadmap.md](gitlab-client-roadmap.md) — что осталось у GitLab после паритета с GitHub: Snippets, Wiki, несколько инстансов и проверки.
- [npm-release.md](npm-release.md) — что осталось после публикации `0.13.0`: чистая установка, `projector-install-desktop`, 2FA и редкий сбой правки ролей на Windows.
- [opencode-followup-handoff.md](opencode-followup-handoff.md) — передача по обрыву хода после отчёта фонового сабагента: evidence из баз, гонка на снятии последнего удержания, фикс и открытые риски.
- [qwencloud-media-integration.md](qwencloud-media-integration.md) — медиа-API и баланс QwenCloud: проверенные эндпоинты, адаптеры, временный ключ и открытые решения по интеграции.
- [t3code.md](t3code.md) — разбор `pingdotgg/t3code`: какие фичи и механики забрать, что не брать, оценки и открытые вопросы.
- [dictation.md](dictation.md) — диктовка в композер реализована: остались живые проверки провайдеров, язык, словарь и дополнительные возможности.
- [agent-errors.md](agent-errors.md) — реализация обработки ошибок агентов: контракт, классификация, квота и продолжение.
- [workflow-alternatives.md](workflow-alternatives.md) — развитие workflows по мотивам Orca, DeepSeek Harness, Effect и OpenCode: recovery, checkpoints, Attempt/Dispatch, идемпотентность, scheduler и Crew UI.
