# Расход и квоты провайдеров из плагина: что осталось

Рабочий документ: только незакрытые пункты. Контракт `projector.contributes.usage`, `api.providers.registerUsageResolver(...)`, модель временных окон `ProviderUsage.windows`, нормализация и TTL-кэш в `packages/server/modules/providers/usage.ts` и слияние `usageKinds` в клиентском выборе вида уже реализованы (см. [plugins.md](../plugins.md)).

Панель «Limits» в духе `dsh-usage-limits` (sidebar + чужой credential bus DSH) **не клонировать**:
индикаторы агента и карточка провайдера — хост. Честный остаток сверки — окна квот и адаптеры
ниже, не UI и не чтение `~/.dsh/plugins/subscriptions`.

## Что осталось

1. **История провайдерских квот в аналитике (`agent/analytics.sqlite`).**
   - `GET /api/providers/usage?id=` пока не пишет снимки в `analytics.sqlite` (в `usage-analytics` хранятся только `provider_samples` для балансов и `limit_samples` для агентов).
   - Для графиков истории квот нужны таблица/запись `recordProviderUsage` и, при необходимости, пакетный маршрут `/api/providers/usages` вместо N отдельных запросов.

2. **Адаптеры OpenCode Zen и Z.AI.**
   - **Go:** встроенный вид провайдера `opencode-go` и агент OpenCode читают `GET https://opencode.ai/inference/go/v1/usage`.
   - **Zen:** публичного usage/balance-эндпоинта для Zen pay-as-you-go нет.
   - **Z.AI:** встроенного вида нет; по внешним источникам используется недокументированный `GET /api/monitor/usage/quota/limit` (окна 5 ч / неделя, единицы `3/6`, регионы `z.ai` и `open.bigmodel.cn`).
   - При ошибках/отсутствии данных резолвер должен честно возвращать `unavailable` с причиной (ключ отклонён / нет плана / недоступно), а не нули.

## Открытые вопросы

1. Есть ли у OpenCode Zen (pay-as-you-go) документированный usage/balance-эндпоинт и совпадает ли ключ с `opencode-go` в `auth.json`?
2. Какой хост и формат у Z.AI в целевом регионе (`z.ai` vs `open.bigmodel.cn`) и приемлем ли недокументированный `/api/monitor/usage/quota/limit` как основа индикатора?
3. Нужна ли история провайдерских квот в `agent/analytics.sqlite`, или достаточно живого значения по кнопке?
4. Привязывать читатель расхода только к отдельному виду провайдера или разрешить сопоставление для существующего `custom`-провайдера?
