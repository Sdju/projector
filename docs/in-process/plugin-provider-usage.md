# Расход и квоты провайдеров из плагина: что осталось

Рабочий документ: только незакрытые пункты. Контракт `projector.contributes.usage`, `api.providers.registerUsageResolver(...)`, нормализация и TTL-кэш в `packages/server/modules/providers/usage.ts` и слияние `usageKinds` в клиентском выборе вида уже реализованы (см. [plugins.md](../plugins.md)).

Панель «Limits» в духе `dsh-usage-limits` (sidebar + чужой credential bus DSH) **не клонировать**:
индикаторы агента и карточка провайдера — хост. Честный остаток сверки — окна квот и адаптеры
ниже, не UI и не чтение `~/.dsh/plugins/subscriptions`.

## Что осталось

1. **Модель временных окон (`windows`) в `ProviderUsage`.**
   - Сейчас `ProviderUsage.quotas` моделирует остаток/всего по модели, а не временные окна (проценты за 5 ч / неделю / месяц с `resetsAt`). `limitPeriodSeconds` работает только для `AgentUsage`.
   - Нужно расширить `ProviderUsage` (или унифицировать с `AgentUsage.windows`) и поддержать отображение окон в карточке провайдера.

2. **История провайдерских квот в аналитике (`agent/analytics.sqlite`).**
   - `GET /api/providers/usage?id=` пока не пишет снимки в `analytics.sqlite` (в `usage-analytics` хранятся только `provider_samples` для балансов и `limit_samples` для агентов).
   - Для графиков истории квот нужны таблица/запись `recordProviderUsage` и, при необходимости, пакетный маршрут `/api/providers/usages` вместо N отдельных запросов.

3. **Адаптеры OpenCode Zen и Z.AI.**
   - **Zen:** в репозитории есть только агентские лимиты Go-подписки (`GET https://opencode.ai/zen/go/v1/usage` с ключом `opencode-go` в `agents-integration/opencode/client.ts`); публичного usage/balance-эндпоинта для Zen pay-as-you-go нет.
   - **Z.AI:** встроенного вида нет; по внешним источникам используется недокументированный `GET /api/monitor/usage/quota/limit` (окна 5 ч / неделя, единицы `3/6`, регионы `z.ai` и `open.bigmodel.cn`).
   - При ошибках/отсутствии данных резолвер должен честно возвращать `unavailable` с причиной (ключ отклонён / нет плана / недоступно), а не нули.

## Открытые вопросы

1. Есть ли у OpenCode Zen (pay-as-you-go) документированный usage/balance-эндпоинт и совпадает ли ключ с `opencode-go` в `auth.json`?
2. Какой хост и формат у Z.AI в целевом регионе (`z.ai` vs `open.bigmodel.cn`) и приемлем ли недокументированный `/api/monitor/usage/quota/limit` как основа индикатора?
3. Временные окна квот: добавлять `windows` в `ProviderUsage` и рисовать как лимиты агента или кодировать в `quotas` с `unit: "%"`?
4. Нужна ли история провайдерских квот в `agent/analytics.sqlite`, или достаточно живого значения по кнопке?
5. Привязывать читатель расхода только к отдельному виду провайдера или разрешить сопоставление для существующего `custom`-провайдера?
