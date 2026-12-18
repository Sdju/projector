# Поведение и ограничения

Системные инварианты, границы безопасности и лимиты Projector. Пользовательские инструкции — [README](../README.md), архитектура — [architecture.md](architecture.md), CLI — [cli.md](cli.md).

## Сервер, режимы и обновления

- **Режимы**: `dev` (Vite + HMR) и `prod` (`dist` на Node, `packages/server/app/standalone.ts`). Выбор в `server-mode`, текущий режим и источник (`checkout`/`npm`/`other`) — `/api/health`.
- **Единый экземпляр**: один сервер на машину (`instance.json`, `launch.lock`); повторный запуск использует работающий процесс.
- **Перезапуск**: `projector mode prod` сначала выполняет `vp build` (ошибка не трогает сервер). Смена `dev`/`prod`, `localhost`/`lan` и `projector restart`/`quit` **завершают терминалы и дочерние процессы** (но не независимые `agent-host`).
- **Логи**: `server.log` ротируется при 10 МиБ (до 5 архивов `server.log.1…5`, проверка каждые 15 с; `PROJECTOR_LOG_MAX_BYTES`, `PROJECTOR_LOG_MAX_FILES`).
- **Установка**: `vp run desktop` ссылается на checkout (при переносе повторить); для npm — `projector-install-desktop`. На Windows `%LOCALAPPDATA%\bin` (`projector.cmd` + `projector`).
- **Обновления**: канал — только npm registry (`latest` принимается при наличии `dist.tarball` и `dist.integrity`; кэш `update.json` ~20 ч; офлайн/5xx не ломают запуск). Checkout не предлагает `npm install -g`. Сервер не обновляет себя сам — выдаёт pinned-команду (`@ai-projector/ide@<ver>` с `--allow-scripts=node-pty`), затем нужен `projector restart`.
- **CLI**: `projects` и `status` читают `projects.json`/`.projector/scenarios.json` без запуска сервера; `--lan`/`--local` действуют только на новый процесс; `--json` пишет JSON в stdout, ошибки в stderr.

## LAN и защита от DNS rebinding

- `network-mode`: `localhost` (по умолчанию) или `lan` (`0.0.0.0`, только HTTP).
- **Локальность определяется по адресу сокета соединения**, а не по `Host` или proxy-заголовкам. Принимаются только `localhost` и числовые IP (защита от DNS rebinding).
- **Пароль**: scrypt-хеш в `lan-password`. Loopback без пароля; сетевые браузеры — 8-часовая `HttpOnly` cookie, клиенты — `Authorization: Bearer <пароль>`. Смена пароля отзывает сессии и сетевые WebSocket; повреждённый файл блокирует LAN. Перезапуск, смена режима и включение OpenAI-шлюза по сети запрещены.

## PWA и Service Worker

- `public/sw.js` включается **только в `prod`** (`/api/health`), ничего не кэширует (навигация в сеть, `/api`/WS/терминалы не перехватываются). В **`dev`** клиент снимает регистрацию SW и чистит кэши `projector-shell-*`. LAN не является доверенным контекстом (SW/установка не работают).

## OpenAI-совместимый шлюз (`/api/openai/v1`)

- `GET /models`, `POST /chat/completions` (`stream: true`), `/completions`, `/embeddings`. Маршрутизация по `model` (иначе активный провайдер); ключи провайдеров не раскрываются.
- Выключен по умолчанию; `PUT /api/openai` (`enabled`, `apiKey`, `origins`) только локально (`openai-gateway.json`, ключ — SHA-256).
- **CORS / Origin / ключ**: принимается свой `Origin` или запросы без `Origin` (curl/SDK). `origins` отдаёт точный origin (никогда `*`, включая preflight и PNA) и понимает `@localhost`/`@lan`. При заданном `apiKey` он обязателен всегда (LAN-пароль не нужен, сессия не создаётся; неверный → `401` OpenAI). Без ключа в `lan` нужен LAN-пароль.

## Проекты, доверие и корзина

- Каталог — `projects.json` (регистрация при первом открытии). Удаление проекта завершает его процессы/терминалы, файлы сохраняются.
- `.projector/scenarios.json`: `cwd` работает только локально (не Docker/Dev Container); режим `window` требует HTTP/HTTPS. Сценарии одного проекта можно держать запущенными одновременно (например, фронтенд и бэкенд); остановка конкретного сценария принимает `commandId`, а без него завершает все запуски проекта.
- **Файлы доверия**: `.projector/roles.json` ([роли](agent-roles.md)) и `.projector/widgets.json` ([виджеты](agent-widgets.md)) неактивны без доверия к SHA-256; любая правка отзывает доверие, симлинки наружу отклоняются.
- **Корзина (`.projector-trash`)**: скрыта из дерева, поиска и Git; метаданные в `.projector-meta`. Подсчёт размеров кэшируется с лимитом **8 с / 500 000 записей**. Восстановление не перезаписывает занятые имена (`(2)`).

## Workspace, просмотрщики и лимиты

- **UI-состояние**: раскладка `dock`, открытые вкладки и замечания ревью живут в `sessionStorage` вкладки, не на сервере. Палитра (`packages/core/modules/launcher`) скрывается по Esc и потере активности **всего окна**.
- **`FileScope`** (`live`, `commit`, `compare`): запись/DnD/импорт только в `live`; поиск в коммите через `git grep`/`git ls-tree` (GitLab blob search с `ref`; GitHub code search без `ref`).
- **Git**: `pull` только fast-forward (расходящиеся ветки отклоняются); HTTPS-remote использует токен GitHub/GitLab через временный askpass.
- **События и `fs.watch`**: вкладки делят SSE через SharedWorker (`projector-events-v1`). `POST /api/agent` с `client`+`stream` → `202` (без потока → `409`). Нерекурсивный `fs.watch` на папки открытых файлов закрывается с потоком страницы.
- **Просмотрщики**: HTML — sandboxed `iframe` без origin Projector (`/api/projects/<id>/site/<path>`, `.git` и выход за проект закрыты); Markdown (Milkdown/Crepe) не меняет файл без правок.
- **Прокси браузера**:
  - Локально: `<хост>.<s|h[порт]>.<ключ>.proxy.localhost:<порт Projector>` (изолированный origin от API Projector).
  - В Hub: `/api/devices/<id>/browser/proxy/<ключ-сайта>/…` в opaque-origin `iframe` (без Hub-cookie/хранилища; `localhost`/LAN разрешаются на удалённом устройстве; Hub пропускает маршрут к устройству, которое проверяет ключ).
  - Чужой сайт не может через прокси обратиться к `localhost`/LAN (только начальная навигация и same-origin локального адреса). Снимаются `X-Frame-Options`/CSP, переписываются ссылки и рантайм `fetch`/XHR/`sendBeacon`/`window.open` (без перезаписи текста JS, без WS/SW); cookie jar до перезапуска; `browser-proxy-key` только странице Projector.
- См. также [hub.md](hub.md), [agent-jobs.md](agent-jobs.md).

### Жёсткие лимиты

| Операция                       | Лимит                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------- |
| Текстовый файл                 | Предупреждение **10 МБ**, потолок **256 МБ**                                 |
| Изображение                    | **8 МБ**                                                                     |
| Поиск (`rg`, без него Node.js) | Запрос **2000** симв., **200** результатов, **5** совпадений/файл            |
| Fuzzy по именам                | **100** путей в панели, **30** для `@` в чате                                |
| Перенос                        | `mv --no-clobber`; без выхода за проект и симлинков                          |
| Импорт (upload)                | По одному до **512 МБ**; конфликт по умолчанию — ошибка                      |
| Архивы (Python 3)              | Без распаковки; **5000** записей, **256 МБ**, **15 с**                       |
| Вложенные Git-репо             | Без симлинков; **2500** каталогов, **100** репозиториев                      |
| Инфо о папке                   | Без раскрытия симлинков; частичный результат > **4 с**                       |
| Терминалы (`node-pty`)         | **24** сессии, **5000** строк; до перезапуска сервера; WS проверяет `Origin` |

## Агент Projector и `agent-host`

- **Контекст**: провайдер из `providers.json` (или `DASHSCOPE_API_KEY`/`OPENAI_URL`/`OPENAI_MODEL`), история `agent/history.sqlite`. `AGENTS.md`/`CLAUDE.md` (до **20 тыс.** знаков) не отменяют подтверждения. Окно вызовов ~90 тыс. знаков; 80% подсказка, 90% автокомпакция (`/compact`); компакция и Судья — с минимальным размышлением. `web_search`/`web_fetch` блокируют LAN и подтверждаются при первом обращении.
- **Пределы**: `PROJECTOR_AGENT_MAX_STEPS`, `PROJECTOR_AGENT_MAX_SECONDS` (15 мин), `PROJECTOR_AGENT_MAX_TOKENS`, `PROJECTOR_AGENT_CONTEXT_TOKENS` (128 000), `PROJECTOR_AGENT_BASH_SECONDS` (без предела); `PROJECTOR_TASK_MAX_*` (без предела).
- **Очередь сообщений**: хранится в истории чата; уточнения во время хода встраиваются до следующего запроса модели (при финальном тексте запускают ещё запрос в том же ходе). При перезапуске неподтверждённая передача повторяется; изображения и адаптеры без steering ждут следующего хода.
- **Отдельный процесс хода**: `packages/cli/app/agent-host.ts` (`projector-runner.ts`, `plugin-runner.ts`). Переживает перезапуск сервера и закрытие вкладки; ожидающие карточки подтверждений сохраняются. Остановка — только `POST /api/agent/cancel` (`SIGTERM`, выход ≤ 2 с).
  - **TTL**: **30 мин** без сервера (`PROJECTOR_AGENT_IDLE_MS`), **1 ч** завершённый ход без клиентов, **24 ч** максимальный возраст хоста.
  - Фоновые субагенты Claude Code удерживают ход до **30 мин**; фоновые команды оболочки не удерживают.

## Внешние агенты и наблюдение за фоном

- Claude Code, Codex, OpenCode, Cursor, Kimi Code, Antigravity (GUI/TUI в `agentModes`). GUI требует проект и **отказывает в Docker/Dev Container**.
- **Claude Code**: плагин `plugins/claude-code` (Agent SDK), режимы `default`/`acceptEdits`/`auto`/`bypassPermissions`.
- **ACP** (`codex-acp`, `opencode acp`, `agent acp`, `kimi acp`, `agy acp`): свежий процесс на ход; OpenCode предпочитает `opencode2` → `opencode`.
- **Antigravity**: официальный `agy acp`, **вычищает `GEMINI_API_KEY`/`GOOGLE_API_KEY`** (если нет override в `launch.json`), скрывает `/logout`; вход через `agy`/`agy acp --login`. Новая сессия по умолчанию выбирает режим `auto` (правки и безопасные команды без подтверждения, опасные — с подтверждением), а не `default`, где подтверждение нужно на каждую команду; явный выбор режима в параметрах агента сохраняется.
- **`nativePromptOnly`**: для тонких бэкендов без инъекции промптов — зависимые возможности помечаются `readonly` и `disabled`.
- **История**: нативные сессии дедуплицируются; пустые сессии и ветки субагентов скрыты (`_meta` / `session_v2.parent_id`).
- **Kimi (фоновые субагенты)**: ход активен, пока работают дети; разрешения идут в тот же чат, итог читается из локальной записи задачи Kimi; новые сообщения ждут в очереди; занятая другим клиентом сессия репортится; «Стоп» прерывает фон.
- **OpenCode (фоновые задачи)**: ход отслеживает детей и принимает новых; новое сообщение пользователя завершает наблюдение. После последнего ребёнка: **5 с** на доставку отчёта + ≥ **3 с** тишины без ACP-обновлений и открытых запросов. Открытый запрос агента удерживает соединение и откладывает **20-минутную** проверку таймаута; keep-alive отсоединённого процесса — **30 мин**. Читает локальную БД OpenCode (несовместимая схема / потеря доступа / разрыв ACP → ошибка наблюдения).
- См. [agent-features.md](agent-features.md), [agent-skills.md](agent-skills.md), [agent-lens.md](agent-lens.md), [agent-side.md](agent-side.md), [chat-forks.md](chat-forks.md), [agent-jobs.md](agent-jobs.md).
