# Плагины-агенты: что осталось

Рабочий документ: только незакрытые пункты. Контракт, манифест, доверие и текущие возможности —
[plugins](../plugins.md); устройство агентов — [architecture](../architecture.md); аналитика —
[analytics](../analytics.md) и [analytics-agent-logs](analytics-agent-logs.md). Примеры вынесенных
агентов — [`plugins/cursor`](../../plugins/cursor) (ACP) и [`plugins/claude-code`](../../plugins/claude-code) (Agent SDK).

Декларативные ACP-агенты, доверие по хешу, `usage.command`, `projector/usage`, `backend.usageLog`,
произвольные не-ACP бэкенды, серверный `PluginScope`, hosted-ход плагина (`app/plugin-runner.ts`) и
тесты выключения во время хода / hosted rejoin уже работают.

## Схема и совместимость

- [ ] `usage.kind: "http"`: решить, нужен ли http-провайдер лимитов и где хранить секрет;
      сейчас в схеме только `command` и `none`.
- [ ] `${plugin}` в `args`: разрешать путь к корню пакета для самодостаточных пакетов или
      оставить только системные бинарники.
- [ ] Пресеты типовых диалектов: имя tool-субагента, terminal `_meta`, очистка файловых чтений,
      retry-статусы, compaction, имена plan-tool. Без них plain ACP теряет то, что встроенные
      агенты делают вручную; паритет не обещать.
- [ ] Не-ACP процесс как пакет: эталон — локальный Factory CLI (`droid exec`, stream-jsonrpc),
      не HTTP Factory и не реестр `agentRuntime` DSH. Без пресета/диалекта такой агент снова
      осядет модулем в ядре. LLM-мост Cursor из DSH не нужен: уже есть `plugins/cursor`.

## Переход встроенных агентов

- [ ] Перенести OpenCode и Codex — по одному, с проверкой диалекта, сессий и фоновых команд
      (Claude Code и Cursor уже вынесены в `plugins/claude-code` и `plugins/cursor`).
- [ ] Всё, что не выражается пресетом, — маленький модуль на агента только в кодовом рантайме;
      до него — отказ с диагностикой, а не тихая деградация.

## Аналитика

- [ ] Явный статус «чат без данных» у агента, который не шлёт `projector/usage` и не имеет
      нативного журнала: сейчас такой агент просто не попадает в разрезы, а не показывает
      причину.
- [ ] Проверить `by-agent`, `by-model`, `project` и `heatmap` на фейковом агенте с `projector/usage`
      и без него (отсутствие цены не должно превращаться в ноль).

## Закрытие

- [ ] Обновить `docs/plugins.md`, `docs/architecture.md`, `docs/analytics.md` и `CHANGELOG.md` по факту.
- [ ] Удалить этот файл и пункт из `docs/in-process/README.md`, когда закрыты пресеты диалектов,
      решение по не-ACP CLI, перенос OpenCode/Codex и статус «чат без данных».
