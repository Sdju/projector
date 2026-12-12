# Выпуск в npm: что осталось

Рабочий документ: только незакрытые проверки. Устройство поставки и процедура публикации —
[distribution](../distribution.md); ограничения установки — там же.

Пакеты `@ai-projector/ide`, `@ai-projector/native` и `@ai-projector/hub` публикуются из GitHub
Release через OIDC с SLSA provenance (актуальная линейка — `0.16.0`). SDK-пакеты
`@ai-projector/plugin-api` и `@ai-projector/workflow-api` подготовлены к публикации; для первого
выпуска новых имён требуется ручная публикация и настройка OIDC trusted publisher (см.
[plugin-distribution-trust](plugin-distribution-trust.md)).

## Открыто

- [ ] Первый ручной выпуск и настройка OIDC trusted publisher для `@ai-projector/plugin-api` и
      `@ai-projector/workflow-api`.
- [ ] `npm install -g` в чистый prefix на npm 11 и npm 12 (`--allow-scripts=node-pty` для IDE,
      `node-pty,node-gtk` для native) ставит пакет, поднимает PTY и prod-сервер.
- [ ] `projector-install-desktop` из глобального пакета создаёт пункт меню и запускает
      `bin/projector` с ресурсами, иконками и рабочим каталогом.
- [ ] После подтверждения OIDC включён режим **Require two-factor authentication and disallow
      tokens** (если ещё не включён).

## Проверки перед закрытием

- [ ] Чистый npm prefix на машине с Node 24: `npm install -g`, запуск, ручное обновление той же
      командой. Машина без Node не является сценарием поставки ([delivery](delivery.md)).
- [ ] `vp run build:distribution` и `vp run check` остаются зелёными.
- [ ] Windows-прогон `agent-project-roles-api.test.mjs` иногда отвечает `400` на правку роли:
      тело ответа теперь попадает в ошибку теста, причина ещё не найдена.

Когда проверки закрыты, удалите этот файл и пункт из `docs/in-process/README.md`; ограничения,
которые останутся навсегда, живут в [distribution](../distribution.md#известные-ограничения-установки).
