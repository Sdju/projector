# Виджеты в ответах агента

Контракты встроенных и проектных Vue-виджетов, стриминга, форм, снимков изображений и докторов. Инструкция создания — `packages/server/modules/agents/projector/system-skills/widgets/SKILL.md`.

## Сквозной модуль и каталог

| Модуль                                                             | Роль                                                                                                                  |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `packages/core/modules/widget-catalog`                             | `WidgetDefinition`, `BUILTIN_WIDGET_NAMES`, `guide()`, `describe(name)`                                               |
| `packages/core/modules/agent-widgets/<имя>/index.ts`               | Декларация встроенного виджета (`defineWidget`, без Vue)                                                              |
| `packages/core/modules/agent-answer`                               | Разбор ответа на markdown/блоки; текстовая выжимка                                                                    |
| `packages/client/modules/agent-widgets/<имя>/`                     | `ui/<Имя>.vue` + `index.ts` (`WidgetEntry`); общие контексты в `_/`                                                   |
| `packages/client/modules/widget-runtime`                           | Реестр (`registerWidget`), `ide.chat.widgets.*`, `split`, `autoclose`, `compile`, `host`, `answer`, `repair`, `reply` |
| `packages/server/modules/project-widgets`                          | `.projector/widgets.json`, SHA-256 доверие, JSON-данные, фильтр промпта                                               |
| `packages/client/modules/project-widgets`                          | Настройки/доверие, project-scope команда `ide.project.widgets.list`                                                   |
| `packages/client/app/widgets.ts`, `packages/server/app/widgets.ts` | Единственные списки регистрации встроенных виджетов                                                                   |

- **Единый источник правды**: промпт возможности `widgets` (`packages/server/app/features.ts`) целиком собирается из `widgetCatalog.guide()`. Оба списка регистрации, `BUILTIN_WIDGET_NAMES` и `defineProps` обязаны совпадать (`packages/client/tests/agent-widgets.test.mjs`).
- **Бюджет справки**: `widgetCatalog.guide()` должен быть **< 5 500 символов** (контрактный тест; промпт и описания каталога ведутся на компактном английском для экономии токенов). Для сложных виджетов допустим компактный `guide` при полных `props`/`notes` в `describe()`.
- **Нет Markdown внутри блоков**: виджет пишется с новой строки без ` ```vue `. Внутри блока `**`, `` ` ``, `-`, `###` и таблицы остаются сырым текстом — используется валидный HTML (`<strong>`, `<code>`, `<ul><li>`, `<h3>`, `<table>`).
- **`special: true`**: сокращает постоянный промпт до `Имя — когда использовать`. Агент обязан вызвать `ide.chat.widgets.describe` (scope `workbench` через `execute_command`; каталог — `ide.chat.widgets.list`) до первого использования; без команд IDE специальные виджеты использовать нельзя.
- **`hidden: true`**: только для legacy-полей (`Input`, `Checks`, `Slider`) — скрыты из `guide()`, но рендерятся и описываются. Новые формы используют единый `Field`.

## Безопасность

- **`reply(данные, "подпись")`**: проверяет `navigator.userActivation`; вызовы из `onMounted`, `watch`, таймеров и программного `.click()` блокируются.
- **`SafeSecretShow` / `show_secret`**: shell-скрипт запускается на сервере только по явному клику (команда видна под кнопкой); **stdout никогда не попадает в ответ, историю и контекст модели**. MCP `show_secret` запускает скрипт в процессе MCP и пушит панель через `POST /api/agent/secret-show/push`, возвращая агенту только `{ shown, delivered }` (в Projector проходит проверку как `bash`).
- **Проверки шаблонов чата и Canvas** отсекают опасные теги, встроенные HTML-обработчики, `v-html`, опасные схемы URL и прямые обращения к ряду глобальных API. Для динамических атрибутов есть дополнительная проверка при создании VNode. Эти фильтры не обеспечивают изоляцию JavaScript. Шаблоны доверенных проектных виджетов проходят отдельную проверку доверия по SHA-256 и компилируются без этих ограничений.
- **Нет песочницы для `<script>`**: `<script>` ответа и `script` в `.projector/widgets.json` всё ещё выполняются на origin Projector; проектные виджеты защищены SHA-256 доверием.

## Снимки локальных изображений

- `![alt](path)` и `<Image src="path" />` (общий резолвер `chatImageSource` из `chat`) фиксируют снимок: один путь в ответе = один снимок. `<Image live src="..." />` читает текущий файл при загрузке (без `fs.watch`).
- Статические ссылки захватываются сервером в потоке (даже при закрытой вкладке); `:src` и старые ответы — при первом успешном запросе. Лимит — **8 МБ**; URL, `data:`, `blob:` и Media API не снапшотятся.
- **Хранение и GC**: объекты по SHA-256 в `$XDG_DATA_HOME/projector/artifacts/objects`, привязки в таблице `chat_images` (`history.sqlite`). Утраченный объект → **HTTP 410** (текущий файл не подставляется). Через **24 ч** после удаления последней ссылки (включая архивы/форки) привязка доступна для GC (при сохранении новых снимков проверяется до **128** записей не чаще раза в час).

## Проектные виджеты (`.projector/widgets.json`)

API: `GET /api/agent/project-widgets?projectId=`, `PUT /api/agent/project-widgets/trust`, `GET /api/agent/project-widgets/data?projectId=&widget=`. Команды: `ide.project.widgets.list`, `ide.project.widgets.trust`.

- **Ограничения полей**:
  - `name` PascalCase 2–40 (латиница/цифры, без коллизий с `BUILTIN_WIDGET_NAMES`, дубликатов и саморекурсии); `summary` ≤ 300; `notes` ≤ 10 × 400; `example` ≤ 4000.
  - `props` ≤ 24: только `string`, `number`, `boolean`, `array`, `object` и `|`.
  - `template` ≤ 40 000: HTML/SVG, встроенные и соседние проектные виджеты; произвольные PascalCase, `<script>` и `<style>` в `template` **запрещены**.
  - `script` ≤ 20 000: **тело функции** (без `import`/`export`), выполняется один раз после первой загрузки `data`, возвращает `{ … }`. Доступны `ref`/`reactive`/`computed`/`watch`/`onMounted`/`reply`, `props`, `data`, `dataErrors`, `dataLoading`, `dataError`, `api`/`useWidgetApi()` (`projectId`, `device`, `signal`, `chat`, `commands.run`, `workspace.openFile`, `plugins.{httpUrl,runCommand}`). **`onBeforeUnmount` отсутствует** — используйте `refresh`.
  - `styles` ≤ 20 000: авто-скоупинг обёрткой виджета (`@media`/`@supports`/`@container`/`@layer`/`@keyframes`/`@font-face`).
  - `data` ≤ 8 JSON-файлов (не JSONC, ≤ 1 МБ; без абсолютных путей, `..`, симлинков наружу, спецфайлов и секретов); `refresh` 5–3600 с (пауза в скрытой вкладке).
  - `answer: true` требует `IntelligentForm` или `Form` в `template`. Невалидные поля/виджеты могут тихо отбрасываться нормализацией.
- **Доверие и доставка**: SHA-256 в секции `widgets` файла `trust.json`; **любая правка отзывает доверие** (недоверенные не попадают в промпт/реестр и не исполняются). Доставка: Projector — system prompt, Claude Code — `systemPrompt.append`, ACP — первое сообщение. Реестр клиента изолирован по `projectId`. Смонтированный ответ держит старое определение до перезагрузки; MCP читает при старте сессии; Form Doctor не чинит ошибки шаблона проектного виджета.

## Прогрессивный стриминг

- **Разбор (`split.ts`)**: строка `<PascalCase` из реестра вне кода; остальное — markdown (`html: true`, DOMPurify). `<script>` внутри блока локален; между блоками — общий для всего ответа (независимо от порядка).
- **Автозакрытие (`autoclose.ts`)**: недописанный хвост отбрасывается, открытые теги закрываются на каждом чанке.
- **Хост без пересоздания (`host.ts`, `AgentWidget.vue`)**: компонент и состояние скрипта создаются один раз, подменяется только render-функция (≤ 1/кадр; `@vue/compiler-dom` ленивый), поэтому DOM и ввод переживают стриминг. При немонотонной смене текста хост пересоздаётся.
- **Обход оптимизаций Vue (`compile.ts`)**: чтобы подмена шаблона обновляла «статические» узлы и SVG, рендер хоста и отложенные слоты идут с **отключённым `setBlockTracking`**, а слоты помечаются как **динамические** — Vue делает полный diff.
- **Терпимость**: во время стриминга неизвестные имена пусты, ошибки дочерних гасятся, блок `inert`; по завершении ошибки и неизвестные имена показываются с исходником.

## `<IntelligentForm>` в композере

- Предпочтительная форма ответа — `<IntelligentForm summary="…">` в конце ответа с `<Field name="…" … />` (и `<Tabs>` при необходимости). Не оборачивайте в `<Card>`/`<Form>` и не добавляйте `<Button submit>` (в композере отправляет общая кнопка; `submit`/`sentLabel` только для сообщения и readonly-снимка).
- Активная и отправленная `<IntelligentForm>` скрываются в ответе (в сообщении пользователя остаётся readonly-снимок с редактированием). Legacy `<Form>` с `<Button submit>` работает для совместимости.
- **Ограничения**: текст после формы выключает режим композера (из нескольких берётся последняя); форма самодостаточна (общий `<script>` ответа в композер/снимок не переносится); переключение на текст не переживает перезагрузку; старые формы в прошлых ответах не создают снимок по клику; `<Button send>` без формы показывает в снимке только кнопку.

## Form Doctor и Answer Doctor

Оба вызывают служебную роль `doctor` (по умолчанию — модель чата), максимум **3 попытки** в одном раунде без серверного состояния (клиент передаёт `attempt`, `limit`, `original`, `originalError`, `previous` и историю).

- **Form Doctor**: сначала детерминированный `repair.ts` (дубли атрибутов, незакрытые теги) + Vue-компилятор; затем `POST /api/agent/form-repair`. Исходная форма остаётся в ответе, проверенная идёт в композер; при провале — обычное текстовое поле без ошибки в чате.
- **Answer Doctor**: после ответа проверяет Vue-разметку и Markdown в текстовых узлах внутри виджетов (игнорирует `code`/`pre`/`script`/`style` и `<` в атрибутах). `POST /api/agent/answer-repair` получает полный список `answerProblems()`, заменяет turn и сохраняет через `persist()`.
- **Жёсткие vs мягкие диагностики и `PROJECTOR-DOCTOR: VALID`**:
  - **Жёсткие**: ошибка компилятора, незакрытый тег/`<script>`, пустой виджет/форма.
  - **Мягкие**: `markdown`, `component`.
  - Вердикт первой строкой `PROJECTOR-DOCTOR: VALID` + причина принимается **только для мягких находок** и кэшируется с FNV-хешем в `turn.formRepair` / `turn.doctor` (правка/повтор меняет хеш). На жёсткой ошибке вердикт отклоняется и немедленно завершает раунд неудачей.

## Тесты

`packages/client/tests/agent-widgets.test.mjs`, `agent-widgets-browser.test.mjs`, `packages/server/tests/project-widgets.test.mjs`, `project-widgets-api.test.mjs`, evals: `evals/scenarios.mjs`, `evals/widget-scenarios.mjs`.
