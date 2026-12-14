# Совместимость псевдобраузера Hub с реальными сайтами

Рабочий документ: только открытые пункты. Начиная с `0.16.0` локальный relay закрывает основные
проблемы origin, браузерных хранилищ, WebSocket и SSE; ниже — оставшаяся работа по fallback-режиму
прямого Hub (opaque-origin iframe), матрице совместимости и диагностике.

## Fallback-режим прямого Hub (opaque-origin iframe)

Когда локальный relay недоступен и страница открывается напрямую через Hub в sandboxed iframe,
клиентские скрипты выполняются не на своём origin и могут ломаться из-за переписывания URL,
sandbox и ограничений браузерных API:

- **Opaque origin.** `localStorage`, `sessionStorage`, IndexedDB, Cache API и service worker могут
  быть недоступны или не сохраняться между страницами; ломаются приложения, проверяющие
  `location.origin`.
- **WebSocket и динамические URL.** Проверить, нужен ли WebSocket через device-scoped reverse
  tunnel с ограничением по nonce, а также перехват динамических `import()`, `Worker`/`SharedWorker`,
  `EventSource`, `script.src`/`iframe.src`/медиа-атрибутов и URL в данных (JSON/JS/WASM).
- **Навигация, аутентификация и CSP/sandbox.** Проверить OAuth/OIDC, redirect после входа, popup-окна,
  cookie (`Domain`, `Path`, `SameSite`, `Secure`), а также API, зависящие от top-level/secure context
  (камера, микрофон, clipboard, fullscreen, downloads, WebAuthn/Passkeys).
- **History API и относительные переходы.** Убедиться, что shim корректно сообщает реальный URL и
  title при History API, redirect и переходах между origin одного устройства.

## Матрица практических проверок

Прогнать единый набор сценариев в обычном браузере, через локальный relay и в прямом Hub fallback:

1. статический сайт и SPA с client-side routing;
2. dev-сервер устройства с HMR;
3. приложение с формой входа и сохранением сессии после перезагрузки;
4. REST/fetch/XHR на другом origin и загрузка файлов;
5. OAuth и popup с возвратом;
6. SSE и WebSocket;
7. приложение с IndexedDB/Cache API/service worker;
8. внешние CDN, изображения, шрифты, видео и WebAssembly.

Для каждого сбоя фиксировать первый неработающий запрос или исключение в консоли и сравнивать с
обычным браузером.

## Диагностика и открытые решения

- Добавить понятную диагностику неподдерживаемых API в fallback-режиме вместо молчаливой поломки.
- Определить, какие сайты автоматически предлагать открывать через локальный relay, напрямую или во
  внешнем браузере.
- Решить, нужен ли WebSocket через device-scoped reverse tunnel в прямом Hub fallback и как
  ограничить его тем же nonce.
- После живых проверок зафиксировать баланс между изоляцией opaque origin и совместимостью хранилищ
  (не ослаблять sandbox без отдельного security-ревью).
