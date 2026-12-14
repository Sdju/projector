# Вклад плагина в ход агента

Рабочий документ. Контракт — [plugins.md](../plugins.md#граница-api-v1-оболочка-не-ход-агента).
Смежные открытые файлы: [plugin-agents](plugin-agents.md), [plugin-subagent-spawn](plugin-subagent-spawn.md),
[plugin-tool-guards](plugin-tool-guards.md), [plugin-provider-usage](plugin-provider-usage.md),
[plugin-ui-overlay](plugin-ui-overlay.md), [plugin-storage-settings](plugin-storage-settings.md).

Сверка с пакетами DeepSeek Harness (Cordis) на **2026-12-14** (версии с GitHub `main`,
коммиты 18–19 ноября 2026). Цель сверки — слепые зоны Projector, не порт Cordis.

## Не работа

Эти сценарии **не** заводятся как задачи плагинного API: хост уже закрывает их, либо это ядро
чужого рантайма.

| Пакет (версия)                         | Почему не порт                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dsh-plugin-hub-ru` 2.3.10             | Каталог, npm/Git и trust — хост. Плагин, который ставит пакеты через CLI и рестартит процесс, ломает модель доверия.                             |
| `dsh-cursor` 0.1.1                     | LLM-адаптер Cursor в composer DSH. В Projector — [`plugins/cursor`](../../plugins/cursor) (ACP).                                                 |
| `dsh-runtime-cursor` 0.1.1             | Адаптер Cursor SDK **с** native tools в реестр `agentRuntime` DSH. Без этого реестра не к чему стыковать; смысл пересекается с `plugins/cursor`. |
| `dsh-runtime-native` 0.1.1             | Обёртка `subagents.startActivation` живого родителя DSH. Без дерева DSH пакет пустой.                                                            |
| `dsh-agent-runtime` 0.1.1              | Реестр сессий native/cursor/droid, RPC, worktrees, chat-tools. Это ядро хоста, не пакет.                                                         |
| `dsh-role-team` 0.1.1 как плагин       | Четыре субагента + маршруты `cursor:`/`droid:` + `sessionController`. Роли и jobs — хост; spawn из плагина не открывать «как DSH».               |
| `dsh-buildboard` 0.2.1 как tldraw      | Общая доска + `tools.register`. Canvas Projector — виджеты агента во вкладке ([canvas](canvas.md)), не бесконечный холст.                        |
| `dsh-usage-limits` 0.1.1 как UI        | Sidebar «Limits» не клонировать. Каркас `contributes.usage` / balances уже есть.                                                                 |
| `whale-girl-ru` 0.4.0-ru.2 как продукт | Overlay/HTTP/settings достаточны для маскота; чат на хост-LLM и jobs-шина — не повод строить Cordis DI.                                          |

## Открытые пробелы

Порядок — от того, без чего сценарий «плагин участвует в ходе» невыразим.

1. **Инструменты и промпт текущего агента.** Нет `tools.register` и секции system prompt.
   Агент не видит вкладку плагина, пока сам не прочитает файлы. Без этого нет доски/гейта/оркестрации
   _как плагина_ — только отдельный бэкенд. Решить: вклад в `apiVersion: 1`, новая версия или
   сознательно «вне контракта».
2. **События хода.** `api.chat` видит смонтированный текст. Нет tool-call, blocked, job/session
   lifecycle. Наблюдатель либо парсит DOM, либо молчит.
3. **Хост-LLM для плагина.** Нет `llm.stream` / списка моделей каскада. Обход — свой ключ в
   settings, минуя квоту и аналитику. Нужен ли узкий `api.host.complete` с учётом расхода.
4. **Запуск чужого агента** — не цель совместимости с DSH; продукт jobs/ролей остаётся в ядре.
   См. пересмотренную рекомендацию в [plugin-subagent-spawn](plugin-subagent-spawn.md).
5. **Политика плана.** Guards есть; нет `contributes.policy`, `judgeAction` наружу и digest-гейта
   «пока артефакт не approved — deny write». Идея jev, не HTTP Jev.
   [plugin-tool-guards](plugin-tool-guards.md).
6. **Не-ACP CLI.** Пример: Factory `droid exec` stream-jsonrpc. Нужны пресеты диалекта, иначе
   каждый рантайм — модуль в ядре. [plugin-agents](plugin-agents.md). Не тащить DSH `agentRuntime`.
7. **Окна квот провайдера + Zen/Z.AI.** Единственный честный остаток usage-limits.
   [plugin-provider-usage](plugin-provider-usage.md).
8. **Оболочка второго порядка** (не ставка): `chat.message.actions`, уведомления,
   `api.files`, слот страницы настроек хоста. Overlay и панели уже закрывают маскот и sidebar.

## Решение, которое не пересматривать без новой причины

Не эмулировать Cordis (`apply`/`inject`/`slots`/`webServer` без префикса, `loader.create`,
рестарт хоста). Манифест остаётся `projector.contributes`. Совместимость с DSH-пакетами
не обещать.

## Закрытие

- Зафиксировать в [plugins.md](../plugins.md) решение по п. 1–3 (вклад в ход / сознательный отказ).
- Удалить этот файл и пункт из [README](README.md), когда решение попало в справочник, а оставшиеся
  пункты живут только в профильных `plugin-*.md`.
